"""Integration checks use a temporary database and simulated DingTalk and voice."""
import asyncio
from base64 import b64encode
from contextlib import asynccontextmanager
from datetime import timedelta
from io import BytesIO
import json

from fastapi.testclient import TestClient
from PIL import Image
import pytest
from starlette.websockets import WebSocketDisconnect

from app import ai, dingtalk_bridge, family_books, growth_books, tour_conversation
from app.config import settings
from app.main import app
from app.media import Storage
from app.models import Asset, Child, GuardianBinding, Observation, Teacher, TeacherConnection, now, uid

CLASS = 'demo-class'
HOME = 'https://school.example'
BOOKS = '/api/growth-books'
FAMILY = '/api/family/books'
AUDIO = b'\0' * 640


def make_record(db, child_id, title='搭了一座桥', stage='confirmed', *, display=True):
    observation = Observation(
        id=uid(), class_id=CLASS, child_id=child_id, teacher_id='demo-teacher', request_key=uid(),
        title=title, notes='孩子换了两块短积木，桥面停稳。', activity='建构区',
        stage=stage, privacy_confirmed=stage == 'confirmed', display_opt_in=display,
        analysis={'story': {'notice': '孩子用一长一短两块积木搭桥，后来把短块垫在底下。'}},
        observed_at=now() - timedelta(hours=1),
    )
    db.add(observation)
    db.commit()
    return observation


def add_photo(db, row):
    key = f'test/{uid()}/safe.jpg'
    Storage().put(key, b'synthetic image', 'image/jpeg')
    db.add(Asset(observation_id=row.id, kind='image', mime='image/jpeg', key=key, filename='test.jpg',
                 sha256=uid(), status='ready', privacy_reviewed=True, frames=[{'safe_key': key}]))
    child = db.get(Child, row.child_id)
    child.display_consent = True
    db.commit()


def book_request(child):
    local_day = now().astimezone(growth_books.growth.LOCAL).date()
    return {'class_id': CLASS, 'child_id': child, 'start': (local_day - timedelta(days=2)).isoformat(), 'end': local_day.isoformat()}


def model_result(identifier):
    return {'title': '一座稳稳的小桥', 'introduction': '这本书记录了一次搭桥的尝试。', 'stories': [{
        'source_id': identifier, 'territory': 'blocks', 'title': '换一块再试',
        'story': '用一长一短两块积木搭桥，再把短块垫在下面。',
        'discovery': '注意到支点的位置会改变桥面的样子。',
        'next_step': '可以准备另一种长度的积木继续比较。', 'caption': '换过的支点',
    }]}


def create_book(client, child):
    response = client.post(BOOKS, json=book_request(child))
    assert response.status_code == 202, response.text
    return response.json()['id']


def make_family(db, child, account):
    row = GuardianBinding(id=uid(), class_id=CLASS, child_id=child, name='合成家长',
                          recipient_id=uid(), source='测试', scope='测试')
    db.add(row)
    db.flush()
    family_books.remember_verified_guardian(db, row, account)
    db.commit()
    return row


def family_client(account):
    reader = TestClient(app, base_url=HOME, headers={'Origin': HOME})
    assert reader.post('/api/family/auth/dingtalk', json={'code': account}).status_code == 200
    return reader


@pytest.fixture
def integrations(monkeypatch):
    monkeypatch.setattr(settings(), 'ai_mode', 'live')
    monkeypatch.setattr(settings(), 'family_books_enabled', True)
    monkeypatch.setattr(settings(), 'cookie_secure', True)
    monkeypatch.setattr(settings(), 'public_base_url', HOME)
    monkeypatch.setattr(settings(), 'dingtalk_corp_id', 'synthetic-school')
    monkeypatch.setattr(settings(), 'dingtalk_app_key', 'test')
    monkeypatch.setattr(settings(), 'dingtalk_app_secret', 'test')
    monkeypatch.setattr(family_books, 'dingtalk_user', lambda code: code)
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', lambda *a, **kw: pytest.fail('unexpected DingTalk command'))
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', lambda *a, **kw: pytest.fail('unexpected DingTalk authorization'))


def test_growth_book_only_generation_then_teacher_publication(client, db, integrations, monkeypatch):
    child_a, child_b = 'demo-child-1', 'demo-child-2'
    record = make_record(db, child_a, '虚构小明的建构发现')
    draft_record = make_record(db, child_a, '未审核记录', stage='review')
    other = make_record(db, child_b, '另一家庭记录')
    db.get(Child, child_a).name = '虚构小明'
    db.commit()
    add_photo(db, record)
    binding_a = make_family(db, child_a, 'reader-a')
    make_family(db, child_b, 'reader-b')
    calls = []

    def model(_model, messages, *, schema, **_):
        assert schema['additionalProperties'] is False
        assert '虚构小明' not in messages[-1]['content']
        ids = [item['id'] for item in json.loads(messages[-1]['content'])]
        assert record.id in ids and draft_record.id not in ids and other.id not in ids
        calls.append(ids)
        return model_result(record.id)

    monkeypatch.setattr(ai, 'chat', model)
    family_a, family_b = family_client('reader-a'), family_client('reader-b')
    assert client.get(BOOKS, params={'child_id': child_a}).json() == []
    assert family_a.get(FAMILY).json() == []
    book_id = create_book(client, child_a)
    assert create_book(client, child_a) == book_id
    assert not calls
    assert growth_books.process_next()
    assert not growth_books.process_next()
    assert len(calls) == 1
    preview = client.get(f'{BOOKS}/{book_id}').json()
    assert preview['state'] == 'draft'
    assert preview['content']['stories'][0]['source_id'] == record.id
    assert client.get(f'{BOOKS}/{book_id}/photos/0').status_code == 200
    assert family_a.get(f'{FAMILY}/{book_id}').status_code == 404
    assert client.post(f'{BOOKS}/{book_id}/publish', json={}).json()['state'] == 'published'
    visible, = family_a.get(FAMILY).json()
    assert visible['id'] == book_id
    reading = family_a.get(f'{FAMILY}/{book_id}').json()
    story = reading['content']['stories'][0]
    assert 'source_id' not in story and 'source_title' not in story
    assert story['photo'] == f'{FAMILY}/{book_id}/photos/0'
    assert family_a.get(story['photo']).headers['cache-control'] == 'no-store'
    assert family_a.get(story['photo']).content == b'synthetic image'
    assert family_b.get(FAMILY).json() == []
    for path in ('', '/photos/0', '/tour'):
        assert family_b.get(f'{FAMILY}/{book_id}{path}').status_code == 404
    assert family_b.post(f'{FAMILY}/{book_id}/ask', json={'question': '最近做了什么'}).status_code == 404
    monkeypatch.setattr(settings(), 'parent_tour_realtime_enabled', True)
    monkeypatch.setattr(settings(), 'family_realtime_enabled', True)
    monkeypatch.setattr(settings(), 'doubao_realtime_api_key', 'fake-token')
    monkeypatch.setattr(tour_conversation, 'doubao_connection', lambda: pytest.fail('unauthorized family reached provider'))
    with pytest.raises(WebSocketDisconnect):
        with family_b.websocket_connect(f'wss://school.example{FAMILY}/{book_id}/call'):
            pass
    assert client.get('/api/family/books').status_code == 401
    assert family_a.get('/api/auth/me').status_code == 401

    make_record(db, child_a, '后来又搭了一次')
    next_id = create_book(client, child_a)
    assert next_id != book_id and growth_books.process_next()
    assert family_a.get(FAMILY).json()[0]['id'] == book_id
    assert family_a.get(f'{FAMILY}/{next_id}').status_code == 404
    assert client.post(f'{BOOKS}/{next_id}/publish', json={}).status_code == 200
    assert family_a.get(f'{FAMILY}/{book_id}').status_code == 404

    record.version += 1
    db.commit()
    assert family_a.get(story['photo']).status_code == 404
    assert family_a.get(FAMILY).json() == []
    newer = create_book(client, child_a)
    assert newer != book_id and growth_books.process_next()
    assert client.post(f'{BOOKS}/{newer}/publish', json={}).status_code == 200
    assert client.post(f'{BOOKS}/{newer}/withdraw', json={}).json()['state'] == 'withdrawn'
    assert family_a.get(f'{FAMILY}/{newer}').status_code == 404
    assert client.post(f'{BOOKS}/{newer}/publish', json={}).status_code == 200
    binding_a.enabled = False
    db.commit()
    assert family_a.get(f'{FAMILY}/{newer}').status_code == 404


def test_generation_rejects_foreign_sources_and_can_retry(client, db, integrations, monkeypatch):
    child = 'demo-child-1'
    assert client.post(BOOKS, json={**book_request(child), 'start': '2000-01-01', 'end': '2000-01-02'}).status_code == 422
    record = make_record(db, child, display=False)
    foreign = make_record(db, 'demo-child-2')
    book_id = create_book(client, child)
    monkeypatch.setattr(ai, 'chat', lambda *a, **kw: model_result(foreign.id))
    assert growth_books.process_next()
    assert client.get(f'{BOOKS}/{book_id}').json()['state'] == 'failed'
    assert client.post(f'{BOOKS}/{book_id}/publish', json={}).status_code == 409
    monkeypatch.setattr(ai, 'chat', lambda *a, **kw: model_result(record.id))
    assert create_book(client, child) == book_id and growth_books.process_next()
    data = client.get(f'{BOOKS}/{book_id}').json()
    assert data['state'] == 'draft' and 'photo' not in data['content']['stories'][0]
    assert data['visual_status'] == 'needs_portrait'
    assert client.get(f'{BOOKS}/{book_id}/photos/0').status_code == 404


def test_growth_book_prefers_originals_and_uses_only_authorized_child_reference(client, db, integrations, monkeypatch):
    child_id, other_id = 'demo-child-1', 'demo-child-2'
    photo = make_record(db, child_id, '搭积木')
    video = make_record(db, child_id, '滚纸筒')
    missing = make_record(db, child_id, '玩水轮')
    add_photo(db, photo)
    frame_key = f'test/{uid()}/frame.jpg'
    Storage().put(frame_key, b'synthetic video frame', 'image/jpeg')
    for record in (photo, video):
        db.add(Asset(observation_id=record.id, kind='video', mime='video/mp4', key=f'test/{uid()}.mp4',
                     filename='synthetic.mp4', sha256=uid(), status='ready', privacy_reviewed=True,
                     frames=[{'safe_key': frame_key, 'time': 1.2}]))
    db.commit()
    make_family(db, child_id, 'reader-a')
    make_family(db, other_id, 'reader-b')

    draft = model_result(photo.id)
    draft['stories'].extend([
        {**draft['stories'][0], 'source_id': video.id, 'title': '滚纸筒'},
        {**draft['stories'][0], 'source_id': missing.id, 'title': '摇动蓝色水轮', 'story': '孩子摇了一下蓝色水轮。'},
    ])
    monkeypatch.setattr(ai, 'chat', lambda *a, **kw: draft)
    art = growth_books.art
    monkeypatch.setattr(art, 'available', lambda: True)
    monkeypatch.setattr(art.batch_vision, 'face_regions', lambda image: [{'x': .2, 'y': .2, 'width': .5, 'height': .5}])
    calls = []

    def draw(story, portrait):
        with Image.open(BytesIO(portrait)) as decoded:
            assert decoded.getpixel((3, 3))[1] > decoded.getpixel((3, 3))[0]
        assert story['source_id'] == missing.id and '蓝色水轮' in story['story']
        calls.append(story['source_id'])
        if len(calls) == 1:
            raise ValueError('synthetic provider failure')
        return b'synthetic AI illustration'

    monkeypatch.setattr(art, 'render_story', draw)

    def portrait_upload(owner, color, confirmed):
        buffer = BytesIO()
        Image.new('RGB', (80, 80), color).save(buffer, 'JPEG')
        return client.post(f'{BOOKS}/portraits/{owner}', files={'photo': ('synthetic.jpg', buffer.getvalue(), 'image/jpeg')},
                           data={'consent_reference': 'synthetic consent', 'consent_confirmed': str(confirmed).lower()})

    assert portrait_upload(other_id, '#f05832', True).status_code == 200
    assert portrait_upload(child_id, '#4faf60', False).status_code == 422
    unillustrated = create_book(client, child_id)
    assert growth_books.process_next()
    assert client.get(f'{BOOKS}/{unillustrated}').json()['visual_status'] == 'needs_portrait'
    assert not calls

    assert portrait_upload(child_id, '#4faf60', True).json()['configured']
    book_id = create_book(client, child_id)
    assert book_id != unillustrated and growth_books.process_next()
    assert client.get(f'{BOOKS}/{book_id}').json()['visual_status'] == 'partial'
    assert client.post(BOOKS, json={**book_request(child_id), 'retry_illustrations': True}).json()['id'] == book_id
    assert growth_books.process_next()
    preview = client.get(f'{BOOKS}/{book_id}').json()
    assert preview['visual_status'] == 'ready'
    stories = {story['source_id']: story for story in preview['content']['stories']}
    assert [stories[row.id]['photo_origin'] for row in (photo, video, missing)] == ['photo', 'frame', 'illustration']
    assert calls == [missing.id, missing.id]
    assert client.get(stories[photo.id]['photo']).content == b'synthetic image'
    assert client.get(stories[video.id]['photo']).content == b'synthetic video frame'
    assert client.get(stories[missing.id]['photo']).content == b'synthetic AI illustration'

    assert client.post(f'{BOOKS}/{book_id}/publish', json={}).status_code == 200
    reader_a, reader_b = family_client('reader-a'), family_client('reader-b')
    published = reader_a.get(f'{FAMILY}/{book_id}').json()
    illustration, = [story for story in published['content']['stories'] if story.get('photo_origin') == 'illustration']
    assert 'source_id' not in illustration
    assert reader_a.get(illustration['photo']).headers['cache-control'] == 'no-store'
    assert reader_b.get(illustration['photo']).status_code == 404
    assert client.delete(f'{BOOKS}/portraits/{child_id}').json()['configured'] is False
    assert reader_a.get(illustration['photo']).status_code == 404
    assert client.get(stories[video.id]['photo']).content == b'synthetic video frame'
    assert client.get(f'{BOOKS}/portraits/{other_id}').json()['configured'] is True


def test_family_matches_only_verified_identity_at_current_binding_version(client, db, integrations):
    binding = make_family(db, 'demo-child-1', 'reader-a')
    with TestClient(app, base_url=HOME, headers={'Origin': HOME}) as reader:
        assert reader.post('/api/family/auth/dingtalk', json={'code': binding.recipient_id}).status_code == 403
        assert reader.post('/api/family/auth/dingtalk', json={'code': 'reader-a'},
                           headers={'Origin': 'https://different.example'}).status_code == 403
        binding.version += 1
        db.commit()
        assert reader.post('/api/family/auth/dingtalk', json={'code': 'reader-a'}).status_code == 403


def test_guardian_reverification_saves_exact_account_mapping(client, db, integrations, monkeypatch):
    row = GuardianBinding(id=uid(), class_id='miya-class', child_id='synthetic-child', name='合成家长',
                          recipient_id='synthetic-recipient', source='测试', scope='测试')
    db.add(row)
    db.add(TeacherConnection(teacher_id='demo-teacher', status='ready', profile='synthetic'))
    db.commit()
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', lambda teacher: {})
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', lambda *a, **kw: {
        'roster': [{'userInfo': {'userId': 'verified-login', 'name': row.name}},
                   {'userInfo': {'userId': 'another-login', 'name': row.name}}],
    })
    accounts = [{'openDingTalkId': row.recipient_id, 'userId': 'verified-login'},
                {'openDingTalkId': 'other-recipient', 'userId': 'another-login'}]
    monkeypatch.setattr(dingtalk_bridge, 'resolve_guardian', lambda *a: accounts)
    teacher = db.get(Teacher, 'demo-teacher')
    assert dingtalk_bridge.verify_guardians(db, teacher, 'miya-class') == 1
    assert db.get(family_books.GuardianIdentity, row.id).account_id == 'verified-login'
    accounts[1]['openDingTalkId'] = row.recipient_id
    assert dingtalk_bridge.verify_guardians(db, teacher, 'miya-class') == 0
    assert db.get(family_books.GuardianIdentity, row.id) is None


def test_realtime_provider_connection_uses_direct_tls(monkeypatch):
    seen = {}
    monkeypatch.setattr(settings(), 'doubao_realtime_api_key', 'synthetic-token')

    def connect(endpoint, **options):
        seen.update(endpoint=endpoint, **options)

    monkeypatch.setattr(tour_conversation, 'connect', connect)
    tour_conversation.doubao_connection()
    assert seen['endpoint'] == 'wss://openspeech.bytedance.com/api/v3/duplex/realtime/dialogue'
    assert seen['additional_headers']['X-Api-Key'] == 'synthetic-token'
    assert seen['proxy'] is None


def test_realtime_relay_pcm_caption_tool_and_close(client, db, monkeypatch):
    child = 'demo-child-1'
    record = make_record(db, child)
    make_record(db, 'demo-child-2', title='其他孩子的秘密活动')
    monkeypatch.setattr(settings(), 'parent_tour_realtime_enabled', True)
    monkeypatch.setattr(settings(), 'doubao_realtime_api_key', 'fake-token')
    calls = []

    class Provider:
        def __init__(self):
            self.events = asyncio.Queue()

        async def send(self, raw):
            message = json.loads(raw)
            calls.append(message)
            if message['type'] == 'input_audio_buffer.append':
                for event in (
                    {'type': 'conversation.item.input_audio_transcription.started'},
                    {'type': 'conversation.item.input_audio_transcription.delta', 'delta': '搭桥'},
                    {'type': 'response.function_call_arguments.done',
                     'items': [{'name': 'search_observations', 'call_id': 'lookup', 'arguments': '{"query":"搭桥"}'}]},
                ):
                    await self.events.put(json.dumps(event))
            elif message['type'] == 'conversation.item.create':
                for event in (
                    {'type': 'response.output_text.delta', 'delta': '这次用积木搭了一座桥。'},
                    {'type': 'response.output_audio.started'},
                    {'type': 'response.output_audio.delta', 'delta': b64encode(AUDIO).decode()},
                ):
                    await self.events.put(json.dumps(event))
            elif message['type'] == 'response.cancel':
                await self.events.put(json.dumps({'type': 'response.canceled'}))
            elif message['type'] == 'session.close':
                await self.events.put(json.dumps({'type': 'session.closed'}))

        async def recv(self):
            return '{"type":"session.created"}'

        def __aiter__(self):
            return self

        async def __anext__(self):
            return await self.events.get()

    @asynccontextmanager
    async def provider():
        yield Provider()

    monkeypatch.setattr(tour_conversation, 'doubao_connection', provider)
    path = f'/api/parent-tour/{child}/call'
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(path, headers={'Origin': 'https://other.example'}):
            pass
    origin = settings().public_base_url
    with client.websocket_connect(path, headers={'Origin': origin}) as socket:
        socket.send_json({'type': 'start', 'consent': True})
        assert socket.receive_json() == {'type': 'ready'}
        socket.send_bytes(AUDIO)
        assert socket.receive_json()['type'] == 'speech_started'
        assert socket.receive_json() == {'type': 'heard', 'delta': '搭桥'}
        assert socket.receive_json()['type'] == 'answer'
        assert socket.receive_json()['type'] == 'speaking'
        assert socket.receive_bytes() == AUDIO
        socket.send_json({'type': 'interrupt'})
        assert socket.receive_json()['type'] == 'interrupted'
        socket.send_json({'type': 'end'})
    kinds = [message['type'] for message in calls]
    assert kinds == ['session.create', 'input_audio_buffer.append', 'conversation.item.create', 'response.cancel', 'session.close']
    tool = calls[2]['items'][0]
    assert tool['call_id'] == 'lookup'
    evidence = json.loads(tool['content'][0]['text'])
    assert [item['title'] for item in evidence] == [record.title]
    assert all('id' not in item for item in evidence)


def test_text_fallback_when_voice_unavailable(client, db, monkeypatch):
    child = 'demo-child-1'
    make_record(db, child)
    monkeypatch.setattr(settings(), 'parent_tour_realtime_enabled', False)
    assert client.get(f'/api/parent-tour/{child}').json()['realtime_available'] is False
    answer = client.post(f'/api/parent-tour/{child}/ask', json={'question': '想看看最近的建构区'})
    assert answer.status_code == 200
    assert answer.json()['mode'] == 'records' and '积木' in answer.json()['reply']


def test_live_guide_speaks_the_generated_stop_and_accepts_voice_navigation(client, db, monkeypatch):
    child = 'demo-child-1'
    record = make_record(db, child)
    other = make_record(db, 'demo-child-2', title='另一份不能进入本次导览的记录')
    pending = make_record(db, child, title='尚未核实的记录', stage='recorded')
    monkeypatch.setattr(settings(), 'ai_mode', 'live')
    monkeypatch.setattr(settings(), 'parent_tour_realtime_enabled', True)
    monkeypatch.setattr(settings(), 'doubao_realtime_api_key', 'fake-token')
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', lambda *a, **k: pytest.fail('must not call DingTalk'))
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', lambda *a, **k: pytest.fail('must not call DingTalk'))
    lines = ['您好，欢迎来到氧气教室。', '现在走到建构区。孩子把短积木垫在桥面底下。', '最后，我们一起回看成长档案。']
    expected_stops = ('welcome', record.id, 'archive')
    plan = client.get(f'/api/parent-tour/{child}').json()['stops']
    positions = {stop['id']: index for index, stop in enumerate(plan, 1)}
    private_values = (other.title, pending.title, record.id, db.get(Child, child).name)
    drafts = []
    reads = []

    def draft(_model, messages, **_options):
        content = messages[-1]['content']
        drafts.append(content)
        assert '用一长一短两块积木搭桥' in content
        for private in private_values:
            assert private not in content
        return {'stops': [{'position': positions[stop], 'text': line} for stop, line in zip(expected_stops, lines)]}

    class Provider:
        def __init__(self):
            self.events = asyncio.Queue()

        async def send(self, raw):
            message = json.loads(raw)
            events = []
            if message['type'] == 'speech_text_buffer.commit':
                reads.append(message['text'])
                events = [
                    {'type': 'response.output_audio.started'},
                    {'type': 'response.output_audio.delta', 'delta': b64encode(AUDIO).decode()},
                    {'type': 'response.output_audio.done'},
                ]
            elif message['type'] == 'input_audio_buffer.append':
                events = [
                    {'type': 'conversation.item.input_audio_transcription.started'},
                    {'type': 'conversation.item.input_audio_transcription.delta', 'delta': '请带我去下一站。'},
                    {'type': 'conversation.item.input_audio_transcription.completed'},
                    {'type': 'response.output_text.delta', 'delta': '这段通话回应应该被忽略。'},
                ]
            elif message['type'] == 'session.close':
                events = [{'type': 'session.closed'}]
            for event in events:
                await self.events.put(json.dumps(event))

        async def recv(self):
            return '{"type":"session.created"}'

        def __aiter__(self):
            return self

        async def __anext__(self):
            return await self.events.get()

    @asynccontextmanager
    async def provider():
        yield Provider()

    monkeypatch.setattr(ai, 'chat', draft)
    monkeypatch.setattr(tour_conversation, 'doubao_connection', provider)
    with client.websocket_connect(f'/api/parent-tour/{child}/call',
                                  headers={'Origin': settings().public_base_url}) as socket:
        socket.send_json({'type': 'start', 'consent': True})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'guide', 'stop_id': other.id, 'turn': 1})
        assert socket.receive_json()['type'] == 'guide_error'
        assert not reads
        for index, stop_id in enumerate(expected_stops, 2):
            socket.send_json({'type': 'guide', 'stop_id': stop_id, 'turn': index})
            assert socket.receive_json() == {
                'type': 'guide_started', 'turn': index, 'text': lines[index - 2], 'mode': 'ai',
            }
            assert socket.receive_bytes() == AUDIO
            assert socket.receive_json() == {'type': 'guide_done', 'turn': index}
            if stop_id == 'welcome':
                socket.send_bytes(AUDIO)
                assert socket.receive_json()['type'] == 'speech_started'
                assert socket.receive_json()['type'] == 'heard'
                assert socket.receive_json() == {'type': 'navigate', 'direction': 1}
        socket.send_json({'type': 'end'})
    assert reads == lines
    assert len(drafts) == 1


def test_parent_and_family_tour_stops_include_module_metadata_and_safe_photos(client, db, integrations, monkeypatch):
    child_a, child_b = 'demo-child-1', 'demo-child-2'
    first = make_record(db, child_a, '第一次搭桥')
    first.observed_at = now() - timedelta(hours=3)
    first.analysis = {
        'story': {'notice': '一开始把长积木平铺在地面。', 'recognize': '在尝试空间延展。', 'respond': '在家可一起比长短。'},
        'facts': [{'text': '连续排列三块长积木'}],
        'quotes': [{'text': '我要给小车铺路'}],
    }
    second = make_record(db, child_a, '第二次搭起高桥')
    second.analysis = {
        'story': {'notice': '后来换了两块短积木垫高桥墩。', 'recognize': '开始探索平衡与高度。', 'respond': '准备不同高度的纸盒继续实验。'},
        'facts': [{'text': '用短积木支撑桥面'}],
        'quotes': [{'text': '你看它不会倒了'}],
    }
    db.commit()
    add_photo(db, second)

    # Teacher tour plan includes rich module fields & authorized photo endpoint with no-store
    plan = client.get(f'/api/parent-tour/{child_a}').json()
    stops = plan['stops']
    assert stops[0]['id'] == 'welcome' and stops[0]['module_kind'] == 'welcome' and stops[0]['place'] == 'entry'
    obs_stop = next(s for s in stops if s['id'] == second.id)
    assert obs_stop['module_kind'] == 'observation'
    assert obs_stop['module_label'] == '建构探索板块'
    assert obs_stop['recognize'] and obs_stop['respond'] and obs_stop['facts']
    assert obs_stop['photo'] == f'/api/parent-tour/{child_a}/stops/{second.id}/photo'
    photo_resp = client.get(obs_stop['photo'])
    assert photo_resp.status_code == 200 and 'no-store' in photo_resp.headers['cache-control']
    assert client.get(f'/api/parent-tour/{child_b}/stops/{second.id}/photo').status_code == 404
    archive_stop = stops[-1]
    assert archive_stop['id'] == 'archive' and archive_stop['then_now'] is not None
    assert len(archive_stop['family_tips']) >= 1

    # Family published book tour exposes module stops + welcome/archive without source_id leaks
    make_family(db, child_a, 'reader-tour')
    draft = model_result(second.id)
    draft['stories'].append({
        **draft['stories'][0], 'source_id': first.id, 'title': '给小车铺长路', 'story': '把长积木平铺在地面。',
    })
    monkeypatch.setattr(ai, 'chat', lambda *a, **kw: draft)
    book_id = create_book(client, child_a)
    assert growth_books.process_next()
    assert client.post(f'{BOOKS}/{book_id}/publish', json={}).status_code == 200
    reader = family_client('reader-tour')
    fam_stops = reader.get(f'{FAMILY}/{book_id}/tour').json()['stops']
    assert fam_stops[0]['id'] == 'welcome' and fam_stops[-1]['id'] == 'archive'
    assert fam_stops[-1]['then_now'] is not None
    chapter = next(s for s in fam_stops if s['id'] == 'chapter-0')
    assert chapter['photo'] == f'{FAMILY}/{book_id}/photos/0'
    assert 'source_id' not in chapter and 'source_title' not in chapter
