"""Extend the already authorized formal class table and bind history tables."""

import json
import os
from pathlib import Path
import tempfile
import sys

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / '.runtime/formal.env'
sys.path.insert(0,str(ROOT/'backend'))

care_fields = {
    'child': ('幼儿编号','text'), 'interpretation': ('可能的理解','text'),
    'action': ('建议做法','text'), 'phrase': ('参考话术','text'),
    'attachments': ('教师审核附件','attachment'),
}
history_tables = {
    'observation': ('观察档案', {'key':'记录编号','revision':'版本','state':'状态','child':'幼儿编号','day':'观察日期',
        'title':'标题','context':'活动情境','notice':'注意','recognize':'识别','respond':'回应','clues':'观察线索'}),
    'action': ('支持回访', {'key':'记录编号','revision':'版本','state':'状态','child':'幼儿编号','day':'安排日期',
        'title':'标题','observation':'来源观察','suggestion':'行动建议','question':'回访问题','response':'实际反馈','completed':'完成日期'}),
}


def read_environment():
    return {k:v for k,v in dotenv_values(ENV,interpolate=False).items() if v is not None}


def install_payload(config, environment):
    existing = ENV.read_text().splitlines()
    retained = [line for line in existing if line.split('=',1)[0].strip() not in config]
    for name,value in config.items():
        # Quotes round-trip JSON safely through python-dotenv.
        retained.append(f"{name}='{value.replace(chr(92),chr(92)*2).replace(chr(39),chr(92)+chr(39))}'")
    merged = '\n'.join(retained)+'\n'
    file = tempfile.NamedTemporaryFile(dir=ENV.parent,delete=False)
    temporary=Path(file.name)
    try:
        with file:
            file.write(merged.encode())
        parsed=dotenv_values(temporary,interpolate=False)
        if not all(parsed.get(k)==v for k,v in config.items()) or any(
                parsed.get(k)!=v for k,v in environment.items() if k not in config):
            raise RuntimeError('新配置无法完整读回')
        temporary.replace(ENV)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    environment=read_environment()
    os.environ.update(environment)
    os.environ['APP_MODE']='local'
    from app.config import settings
    from app.db import SessionLocal
    from app.dingtalk_bridge import inspect_identity, run_dws
    from app.models import Classroom, Teacher
    from app.table_sync import care_target, verified

    config = settings()
    original = care_target(config.care_aitable_table)
    base = config.care_aitable_base_id
    class_id = config.care_aitable_class_id
    with SessionLocal() as db:
        admin = db.get(Teacher,config.care_aitable_teacher_id)
        room = db.get(Classroom,class_id)
        if not admin or not admin.active or admin.role!='admin' or class_id not in admin.class_ids or not room:
            raise RuntimeError('现有班级或管理员绑定不完整')
        profile=inspect_identity(admin)['profile']
        authorized_ids={teacher.ding_user_id for teacher in db.query(Teacher).filter_by(active=True)
                        if teacher.ding_user_id and class_id in teacher.class_ids}
        db.rollback()

        def call(*args):
            result=run_dws(admin.id,list(args),profile=profile,timeout=120)
            if not verified(result):
                raise RuntimeError(f'钉钉尚未确认 {args[0]} {args[1]}，已保留当前状态供核对')
            return result.get('data',result)

        share=call('drive','permission','get-setting','--node',base)
        acl=call('drive','permission','list','--node',base,'--limit','50')
        permissions=acl.get('permissions')
        if (share.get('shareScope',{}).get('visibility')!='PRIVATE' or acl.get('hasMore')
            or acl.get('truncated') or not permissions or any(
                item.get('type')!='USER' or item.get('id') not in authorized_ids
                or item.get('outer') for item in permissions)):
            raise RuntimeError('目标钉钉空间的班级访问范围尚未核实')

        def table_args(ident):
            return ['--base-id',base,'--table-id',ident]

        def table(ident):
            matches=call('aitable','+table-get',*table_args(ident)).get('tables') or []
            return next(row for row in matches if row.get('tableId')==ident)

        def mapping(ident, desired):
            fields={row['fieldName']:row for row in table(ident)['fields']}
            found={}
            for key,(name,kind) in desired.items():
                row=fields.get(name)
                if not row or row.get('type','').lower()!=kind.lower():
                    raise RuntimeError(f'钉钉表结构尚未读回：{name}')
                found[key]=row['fieldId']
            return found

        table_id=original['table_id']
        current=table(table_id)
        title=f'{room.name}回应性照护记录表'
        fields_by_name={item['fieldName']:item for item in current['fields']}
        missing=[{'fieldName':name,'type':kind} for name,kind in care_fields.values() if name not in fields_by_name]
        if missing:
            call('aitable','field','create',*table_args(table_id),'--fields',json.dumps(missing,ensure_ascii=False),'--wait')
        field_ids=mapping(table_id,care_fields)
        if current['tableName']!=title:
            call('aitable','table','update',*table_args(table_id),'--name',title)
        care_table=table(table_id)
        if care_table['tableName']!=title:
            raise RuntimeError('班级照护表名称尚未读回')
        forms=call('aitable','form','list',*table_args(table_id)).get('formViews') or []
        if len(forms)!=1:
            raise RuntimeError('现有表单视图不唯一，请复核')
        form=forms[0]
        if form['name']!=title:
            call('aitable','form','update',*table_args(table_id),'--view-id',form['viewId'],'--title',title)
        result=call('aitable','form','list',*table_args(table_id))
        if not any(row.get('name')==title and row.get('viewId')==form['viewId'] for row in result.get('formViews',[])):
            raise RuntimeError('班级表单名称尚未读回')

        tables=call('aitable','+list-tables','--base',base).get('tables') or []
        bindings={}
        for kind,(name,names) in history_tables.items():
            full_title=room.name+name
            matches=[row for row in tables if row.get('tableName')==full_title]
            fields={key:(field_name,'text') for key,field_name in names.items()}
            if len(matches)>1:
                raise RuntimeError(f'同名表不唯一：{full_title}')
            if matches:
                ident=matches[0]['tableId']
            else:
                arguments=[{'fieldName':name,'type':type_} for name,type_ in fields.values()]
                created=call('aitable','+table-bootstrap','--base-id',base,'--name',full_title,
                    '--fields',json.dumps(arguments,ensure_ascii=False),'--yes')
                ident=created['resolved']['tableId']
            bound=table(ident)
            bindings[kind]={'table_id':ident,'fields':mapping(ident,fields),'table_url':bound.get('url','')}
        care_target_new={**original,'fields':{**original['fields'],**field_ids},
                         'table_url':care_table.get('url',''),'form_id':form['viewId']}
        install_payload({
            'CARE_AITABLE_TABLE':json.dumps(care_target_new,ensure_ascii=False,separators=(',',':')),
            'AITABLE_SYNC_ENABLED':'true','AITABLE_CLASS_ID':class_id,'AITABLE_BASE_ID':base,
            'AITABLE_TEACHER_ID':admin.id,'AITABLE_TABLES':json.dumps(bindings,ensure_ascii=False,separators=(',',':')),
        },environment)
        print(json.dumps({'class':room.name,'private_members':len(permissions),'care_table':title,
            'care_fields':len(care_target_new['fields']),'care_url':care_target_new['table_url'],
            'history_tables':{kind:{'name':room.name+history_tables[kind][0],'url':table['table_url']}
                for kind,table in bindings.items()},'verified':True},ensure_ascii=False))


if __name__=='__main__':
    main()
