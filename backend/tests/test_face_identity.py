import hashlib
import io
from types import SimpleNamespace
from unittest.mock import patch

from cryptography.fernet import Fernet
from PIL import Image

from app import identity
from app.db import SessionLocal
from app.media import Storage
from app.models import Asset, BatchMedia, Child, Observation, ObservationBatch, now


def _jpeg_bytes(color=(180, 140, 110)) -> bytes:
    buf = io.BytesIO()
    Image.new('RGB', (240, 240), color=color).save(buf, format='JPEG')
    return buf.getvalue()


def _fake_settings(tmp_path, key: str, model_file, model_hash: str, *, mode='formal', enabled=True):
    return SimpleNamespace(
        app_mode=mode,
        face_matching_enabled=enabled,
        face_template_key=key,
        face_model_sha256=model_hash,
        face_model_path=model_file,
        vision_models_path=tmp_path,
        face_match_threshold=0.38,
        face_min_margin=0.05,
        storage_path=tmp_path,
    )


def _setup_formal_identity(tmp_path):
    key = Fernet.generate_key().decode()
    model_file = tmp_path / 'sface.onnx'
    model_file.write_bytes(b'dummy-sface-model-bytes')
    model_hash = hashlib.sha256(model_file.read_bytes()).hexdigest()
    return _fake_settings(tmp_path, key, model_file, model_hash)


def test_face_identity_enrollment_privacy_and_auto_match(client, tmp_path):
    # Demo mode keeps biometric enrollment disabled by design
    demo_status = client.get('/api/identities?class_id=demo-class')
    assert demo_status.status_code == 200
    assert demo_status.json()['enabled'] is False
    assert demo_status.json()['configured'] is False

    # Inspect two children from demo-class and create one unconsented child
    with SessionLocal() as db:
        children = db.query(Child).filter_by(class_id='demo-class', consent=True, withdrawn_at=None).all()
        assert len(children) >= 2
        c1, c2 = children[0], children[1]
        c_unconsented = Child(
            id='child-no-consent',
            class_id='demo-class',
            code='NO-CONSENT-01',
            name='未授权测试',
            consent=False,
        )
        db.add(c_unconsented)
        db.commit()
        c1_id, c2_id = c1.id, c2.id

    fake_cfg = _setup_formal_identity(tmp_path)
    vec_c1 = [1.0] + [0.0] * 127
    vec_c2 = [0.0, 1.0] + [0.0] * 126

    with patch.object(identity, 'settings', return_value=fake_cfg):
        # 1. Status reports configured & enabled for teacher/admin
        st = client.get('/api/identities?class_id=demo-class')
        assert st.status_code == 200
        assert st.json()['configured'] is True
        assert st.json()['enabled'] is True
        assert st.json()['admin'] is True

        # 2. Unconsented child MUST be rejected (404)
        with patch.object(identity, 'features', return_value=[((0.5, 0.35), vec_c1)]):
            bad = client.post(
                '/api/identities/child-no-consent/enrollment',
                files=[('photos', ('p1.jpg', _jpeg_bytes(), 'image/jpeg'))],
            )
            assert bad.status_code == 404

            # 3. Single photo enrollment (1-5 photos) succeeds & stores Fernet-encrypted template
            ok1 = client.post(
                f'/api/identities/{c1_id}/enrollment',
                files=[('photos', ('c1.jpg', _jpeg_bytes((200, 150, 120)), 'image/jpeg'))],
            )
            assert ok1.status_code == 200
            assert ok1.json() == {'ok': True, 'samples': 1}

        with patch.object(identity, 'features', return_value=[((0.5, 0.35), vec_c2)]):
            ok2 = client.post(
                f'/api/identities/{c2_id}/enrollment',
                files=[('photos', ('c2.jpg', _jpeg_bytes((110, 140, 200)), 'image/jpeg'))],
            )
            assert ok2.status_code == 200
            assert ok2.json() == {'ok': True, 'samples': 1}

        # Verify template in DB is encrypted (never plaintext vector JSON)
        with SessionLocal() as db:
            row = db.get(identity.Identity, c1_id)
            assert row is not None
            assert row.template.startswith('gAAAAA')
            assert '1.0' not in row.template

        # 4. Create an observation batch with a ready image containing 1 detected person box
        storage = Storage()
        raw_bytes = _jpeg_bytes((205, 160, 125))
        raw_key = 'test/frame_c1.jpg'
        storage.put(raw_key, raw_bytes, 'image/jpeg')
        with SessionLocal() as db:
            batch = ObservationBatch(
                id='batch-face-1',
                class_id='demo-class',
                teacher_id='demo-teacher',
                request_key='req-face-1',
                child_ids=[],
                notes='',
                stage='mapping',
                version=1,
                input_hash='hash-face-1',
            )
            media = BatchMedia(
                id='media-face-1',
                batch_id=batch.id,
                kind='image',
                filename='play.jpg',
                mime='image/jpeg',
                key=raw_key,
                sha256=hashlib.sha256(raw_bytes).hexdigest(),
                status='ready',
                privacy_reviewed=True,
                frames=[{'index': 0, 'time': 0.0, 'raw_key': raw_key, 'safe_key': raw_key, 'masks': []}],
                people=[{
                    'id': 'media-face-1-P1',
                    'child_id': '',
                    'boxes': [{'frame': 0, 'box': {'x': 0.2, 'y': 0.1, 'width': 0.5, 'height': 0.8}}],
                    'ambiguous': False,
                }],
            )
            db.add(batch)
            db.add(media)
            db.commit()

        # Run auto-match-faces endpoint — should identify c1 with high confidence
        with patch.object(identity, 'features', return_value=[((0.45, 0.35), vec_c1)]):
            matched = client.post('/api/observation-batches/batch-face-1/auto-match-faces')
            assert matched.status_code == 200
            payload = matched.json()
            assert payload['matched'] == 1
            assert payload['enrolled_count'] == 2
            person = payload['batch']['media'][0]['people'][0]
            assert person['suggested_child_id'] == c1_id
            assert person['suggested_confidence'] >= 0.99

            # Enroll-from-batch merges additional angle sample into c1 template
            merged = client.post(
                f'/api/identities/{c1_id}/enroll-from-batch',
                json={'batch_id': 'batch-face-1', 'media_id': 'media-face-1', 'person_id': 'media-face-1-P1'},
            )
            assert merged.status_code == 200
            assert merged.json()['samples'] == 2

        # 5. Revoking enrollment clears template & removes suggested_child_id from batch media
        rev = client.delete(f'/api/identities/{c1_id}/enrollment')
        assert rev.status_code == 200
        with SessionLocal() as db:
            m = db.get(BatchMedia, 'media-face-1')
            assert 'suggested_child_id' not in m.people[0]

        # 6. Bootstrap from confirmed observations learns c1 again cleanly
        obs_bytes = _jpeg_bytes((190, 150, 110))
        obs_key = 'test/obs_confirmed_c1.jpg'
        storage.put(obs_key, obs_bytes, 'image/jpeg')
        with SessionLocal() as db:
            obs = Observation(
                id='obs-confirmed-face-1',
                request_key='req-obs-face-1',
                class_id='demo-class',
                child_id=c1_id,
                teacher_id='demo-teacher',
                title='搭积木',
                observed_at=now(),
                stage='confirmed',
                notes='搭积木',
            )
            asset = Asset(
                id='asset-confirmed-face-1',
                observation_id=obs.id,
                kind='image',
                filename='c1_play.jpg',
                mime='image/jpeg',
                key=obs_key,
                sha256=hashlib.sha256(obs_bytes).hexdigest(),
                frames=[{'raw_key': obs_key}],
            )
            db.add(obs)
            db.add(asset)
            db.commit()

        with patch.object(identity, 'features', return_value=[((0.5, 0.35), vec_c1)]):
            boot = client.post('/api/identities/bootstrap-from-confirmed', json={'class_id': 'demo-class'})
            assert boot.status_code == 200
            data = boot.json()
            assert data['ok'] is True
            assert data['total_enrolled'] == 2
            assert len(data['learned']) == 1
