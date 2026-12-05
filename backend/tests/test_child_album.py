from io import BytesIO

import pytest
from PIL import Image

from app import batch_vision, dingtalk_bridge, identity
from app.child_album import AlbumReview
from app.media import Storage, jpeg
from app.models import Asset, BatchMedia, Child, Observation, ObservationBatch, Teacher


@pytest.fixture(autouse=True)
def no_dingtalk(monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail('Album tests should never call DingTalk')
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', unexpected)


def add_synthetic_media(db):
    box = {'x': .2, 'y': .1, 'width': .5, 'height': .8}
    image = jpeg(Image.new('RGB', (200, 100), '#9bb4a5'))
    storage = Storage()
    for key in ['album/1.jpg', 'album/2.jpg', 'album/attached.jpg']:
        storage.put(key, image, 'image/jpeg')
    batch = ObservationBatch(id='album-batch', class_id='demo-class', teacher_id='demo-teacher',
                             request_key='album-batch-request', input_hash='album-batch', stage='mapping')
    media = BatchMedia(id='album-video', batch_id=batch.id, kind='video', mime='video/mp4', filename='合成视频.mp4',
                       key='album/video.mp4', sha256='album-video', status='ready',
                       frames=[{'time': 1.25, 'raw_key': 'album/1.jpg'}, {'time': 3.5, 'raw_key': 'album/2.jpg'}],
                       people=[{'id': 'album-video-P1', 'child_id': None, 'suggested_child_id': 'demo-child-1',
                                'boxes': [{'frame': 0, 'box': box}, {'frame': 1, 'box': box}]}])
    observation = Observation(id='album-observation', class_id='demo-class', child_id='demo-child-1',
                              teacher_id='demo-teacher', request_key='album-observation-request',
                              title='已审核的合成观察', stage='confirmed')
    asset = Asset(id='album-attachment', observation_id=observation.id, kind='image', mime='image/jpeg',
                  filename='观察照片.jpg', key='album/attached.jpg', sha256='album-attachment', status='ready')
    db.add_all([batch, media, observation, asset])
    db.commit()


ROOT = '/api/child-album/demo-class'


def edit(client, entry, action, **fields):
    return client.patch(f'{ROOT}/{entry["source"]}/{entry["media_id"]}/{entry["id"]}',
                        json={'revision': entry['revision'], 'action': action, **fields})


def test_album_matches_pending_and_reassigns_without_changing_observation(client, db, monkeypatch):
    add_synthetic_media(db)
    monkeypatch.setattr(identity, 'enrolled_ids', lambda *_: {'demo-child-1'})
    pending_response = client.get(ROOT)
    assert pending_response.status_code == 200, pending_response.text
    data = pending_response.json()
    assert data['pending'] == 1
    entry = data['items'][0]
    assert entry['suggested_id'] == 'demo-child-1'
    assert entry['child_id'] is None
    assert {'frame', 'face'} == {i['kind'] for i in entry['images']}

    child1 = client.get(ROOT, params={'child_id': 'demo-child-1', 'kind': 'photo'}).json()
    photo = next(e for e in child1['items'] if e['media_id'] == 'album-attachment')
    assert photo['state'] == 'observation'
    assert client.get(photo['thumbnail']).status_code == 200

    assert edit(client, entry, 'assign', child_id='demo-child-1').status_code == 200
    assert client.get(ROOT).json()['pending'] == 0
    assert edit(client, entry, 'assign', child_id='demo-child-2').status_code == 409
    first = client.get(ROOT, params={'child_id': 'demo-child-1', 'kind': 'frame'}).json()['items'][0]
    assert first['state'] == 'reviewed'
    assert edit(client, first, 'assign', child_id='demo-child-2').status_code == 200
    assert client.get(ROOT, params={'child_id': 'demo-child-1', 'kind': 'frame'}).json()['items'] == []
    second = client.get(ROOT, params={'child_id': 'demo-child-2', 'kind': 'frame'}).json()['items'][0]
    assert second['id'] == entry['id']
    assert second['child_id'] == 'demo-child-2'
    db.expire_all()
    assert db.get(BatchMedia, 'album-video').people[0]['child_id'] is None
    assert db.get(Observation, 'album-observation').child_id == 'demo-child-1'


def test_album_crops_and_removes_individual_views_without_removing_media(client, db, monkeypatch):
    add_synthetic_media(db)
    entry = client.get(ROOT).json()['items'][0]
    face = next(image for image in entry['images'] if image['kind'] == 'face')
    frame = next(image for image in entry['images'] if image['kind'] == 'frame')
    assert len(entry['images']) == 2
    assert frame['time'] == 1.25
    assert face['time'] is None  # A face may come from a clearer frame of the same person.
    monkeypatch.setattr(batch_vision, 'face_regions', lambda image: [
        {'x': .3, 'y': .2, 'width': .2, 'height': .3},
        {'x': .78, 'y': .25, 'width': .12, 'height': .25},
    ])
    response = client.get(face['url'])
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'no-store'
    assert Image.open(BytesIO(response.content)).size == (40, 30)
    assert Image.open(BytesIO(client.get(frame['url']).content)).size == (200, 100)
    assert Image.open(BytesIO(client.get(entry['thumbnail']).content)).size == (100, 80)

    assert edit(client, entry, 'remove_image', image_id=face['id']).status_code == 200
    assert client.get(face['url']).status_code == 404
    assert client.get(frame['url']).status_code == 200
    updated = client.get(ROOT).json()['items'][0]
    assert [image['kind'] for image in updated['images']] == ['frame']
    assert edit(client, updated, 'remove_entry').status_code == 200
    assert client.get(ROOT).json()['items'] == []
    assert client.get(frame['url']).status_code == 404
    assert Storage().exists('album/1.jpg')
    assert db.get(BatchMedia, 'album-video').status == 'ready'
    assert db.get(AlbumReview, updated['id']).removed


def test_video_combines_confirmed_tracks_per_child_and_tries_a_clearer_portrait(client, db, monkeypatch):
    add_synthetic_media(db)
    media = db.get(BatchMedia, 'album-video')
    first, second = media.people[0]['boxes']
    smaller = {**second, 'box': {**second['box'], 'width': .4}}
    neighbor = {**first, 'box': {'x': .78, 'y': .1, 'width': .2, 'height': .8}}
    media.people = [
        {'id': 'first', 'child_id': 'demo-child-1', 'boxes': [first]},
        {'id': 'second', 'child_id': 'demo-child-1', 'boxes': [smaller]},
        {'id': 'neighbor', 'child_id': 'demo-child-2', 'boxes': [neighbor]},
    ]
    db.commit()
    Storage().put('album/2.jpg', jpeg(Image.new('RGB', (200, 100), '#496251')), 'image/jpeg')

    def find_face(image):
        return [{'x': .3, 'y': .2, 'width': .2, 'height': .3}] if image.getpixel((0, 0))[0] < 100 else []

    monkeypatch.setattr(batch_vision, 'face_regions', find_face)
    first_album = client.get(ROOT, params={'child_id': 'demo-child-1', 'kind': 'frame'}).json()
    assert first_album['total'] == 1
    entry = first_album['items'][0]
    frame, portrait = entry['images']
    assert frame['time'] == 1.25
    assert portrait['kind'] == 'face' and portrait['time'] is None
    response = client.get(portrait['url'])
    assert response.status_code == 200
    assert Image.open(BytesIO(response.content)).size == (40, 30)
    assert client.get(ROOT, params={'child_id': 'demo-child-2', 'kind': 'frame'}).json()['total'] == 1

    assert edit(client, entry, 'assign', child_id='demo-child-3').status_code == 200
    assert client.get(ROOT, params={'child_id': 'demo-child-1', 'kind': 'frame'}).json()['total'] == 0
    moved = client.get(ROOT, params={'child_id': 'demo-child-3', 'kind': 'frame'}).json()['items'][0]
    assert moved['id'] == entry['id']
    assert edit(client, moved, 'remove_image', image_id=portrait['id']).status_code == 200
    assert client.get(portrait['url']).status_code == 404
    assert client.get(frame['url']).status_code == 200
    db.expire_all()
    assert len(db.get(BatchMedia, 'album-video').frames) == 2


def test_album_checks_class_role_and_consent_for_reads_and_corrections(client, db):
    add_synthetic_media(db)
    entry = client.get(ROOT).json()['items'][0]
    photo = next(e for e in client.get(ROOT, params={'child_id': 'demo-child-1'}).json()['items']
                 if e['media_id'] == 'album-attachment')
    assert client.get('/api/child-album/other-class').status_code == 403
    assert client.get(photo['thumbnail'].replace('demo-class', 'other-class')).status_code == 403
    db.get(Child, 'demo-child-2').consent = False
    db.commit()
    assert edit(client, entry, 'assign', child_id='demo-child-2').status_code == 422
    db.get(Child, 'demo-child-1').consent = False
    db.commit()
    assert client.get(photo['thumbnail']).status_code == 404
    assert client.get(ROOT, params={'child_id': 'demo-child-1'}).status_code == 404
    db.get(Teacher, 'demo-teacher').role = 'viewer'
    db.commit()
    assert client.get(ROOT).status_code == 403
    assert client.get(entry['thumbnail']).status_code == 403
    assert edit(client, entry, 'remove_entry').status_code == 403


def test_album_avatar_shows_child_head_and_never_uses_non_head_scene(client, db, monkeypatch):
    add_synthetic_media(db)
    # Put a distinct 400x200 image with a colored head region vs gray background
    canvas = Image.new('RGB', (400, 200), '#888888')
    for x in range(140, 220):
        for y in range(20, 100):
            canvas.putpixel((x, y), (220, 175, 145))
    Storage().put('album/attached.jpg', jpeg(canvas), 'image/jpeg')

    # Case 1: observation photo with no face and no person box -> must 404 instead of showing scene/objects
    monkeypatch.setattr(batch_vision, 'face_regions', lambda image: [])
    listing = client.get(ROOT).json()
    album1 = next(a for a in listing['albums'] if a['child_id'] == 'demo-child-1')
    assert album1['cover'] and '/avatar/demo-child-1' in album1['cover']
    assert client.get(album1['cover']).status_code == 404

    # Case 2: observation photo with a single clear face -> square head crop centered around the head
    monkeypatch.setattr(batch_vision, 'face_regions', lambda image: [
        {'x': 160 / 400, 'y': 45 / 200, 'width': 40 / 400, 'height': 40 / 200},
    ])
    resp = client.get(album1['cover'])
    assert resp.status_code == 200
    assert resp.headers['cache-control'] == 'no-store'
    head = Image.open(BytesIO(resp.content))
    assert head.width == head.height
    assert head.width < 120  # Head framing around 40px face, not the full 400x200 scene
    center_pixel = head.getpixel((head.width // 2, head.height // 2))
    assert center_pixel[0] > 180  # Centered on the child's head region

    # Case 3: observation photo with 2 ambiguous faces -> skip it and fall back to an assigned batch face track
    pending = client.get(ROOT).json()['items'][0]
    assert edit(client, pending, 'assign', child_id='demo-child-1').status_code == 200
    Storage().put('album/1.jpg', jpeg(Image.new('RGB', (300, 200), '#6fa88d')), 'image/jpeg')

    def faces_by_size(image):
        if image.size == (400, 200):
            return [
                {'x': .1, 'y': .2, 'width': .1, 'height': .2},
                {'x': .7, 'y': .2, 'width': .1, 'height': .2},
            ]
        return [{'x': .32, 'y': .18, 'width': .16, 'height': .24}]

    monkeypatch.setattr(batch_vision, 'face_regions', faces_by_size)
    updated_album1 = next(a for a in client.get(ROOT).json()['albums'] if a['child_id'] == 'demo-child-1')
    resp2 = client.get(updated_album1['cover'])
    assert resp2.status_code == 200
    head2 = Image.open(BytesIO(resp2.content))
    assert head2.width == head2.height
    assert head2.getpixel((head2.width // 2, head2.height // 2))[1] > 140

    # Consent & role checks on avatar endpoint
    assert client.get('/api/child-album/other-class/avatar/demo-child-1').status_code == 403
    db.get(Child, 'demo-child-1').consent = False
    db.commit()
    assert client.get(updated_album1['cover']).status_code == 404
