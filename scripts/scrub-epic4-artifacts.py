"""Keep trace timing/action structure; discard network bodies, parameters and DOM data.

Playwright request traces include Bearer credentials even when the tests never log them.
Run before upload, including on a failing test. A sanitizer error must block the upload.
"""
import json
from pathlib import Path
import sys
import zipfile

root = Path(sys.argv[1])
for context in root.rglob('*error-context.md'):
    context.unlink()  # accessibility snapshots can include private ballot choices
for path in root.rglob('*.zip'):
    temporary = path.with_suffix('.sanitized.zip')
    with zipfile.ZipFile(path) as source, zipfile.ZipFile(temporary, 'w', zipfile.ZIP_DEFLATED) as target:
        for name in source.namelist():
            if not name.endswith('.trace'):
                continue  # includes .network and resources containing response bodies
            records = []
            for line in source.read(name).decode().splitlines():
                record = json.loads(line)
                kind = record.get('type')
                if kind == 'context-options':
                    fields = ('type', 'version', 'origin', 'browserName', 'platform', 'sdkLanguage',
                              'testIdAttributeName', 'wallTime', 'monotonicTime', 'title')
                elif kind in ('before', 'after', 'input', 'log'):
                    fields = ('type', 'callId', 'parentId', 'startTime', 'endTime', 'time',
                              'apiName', 'class', 'method', 'stepId')
                else:
                    continue
                cleaned = {key: record[key] for key in fields if key in record}
                if kind == 'before':
                    cleaned['params'] = {}
                if 'error' in record:
                    cleaned['error'] = {'message': 'See the masked failure screenshot and test report.'}
                if kind == 'log':
                    cleaned['message'] = '[private details removed]'
                records.append(json.dumps(cleaned))
            target.writestr(name, '\n'.join(records) + '\n')
    temporary.replace(path)
print('Epic 4 trace parameters, network payloads and DOM snapshots removed.')
