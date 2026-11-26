"""Isolated synthetic class only; never imports the real roster or practice totals."""
from .models import Classroom,Teacher,Child

def seed(db):
    if db.get(Classroom,'demo-class'):return
    db.add(Classroom(id='demo-class',name='米芽班 · 独立体验'))
    db.add(Teacher(id='demo-teacher',name='体验教师',role='admin',class_ids=['demo-class']))
    for i in range(1,18):
        db.add(Child(id=f'office-child-{i:02d}',class_id='demo-class',code=f'T{i:02d}',
            name=f'体验幼儿{i:02d}',consent=True,display_consent=True))
    db.commit()
