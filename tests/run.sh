#!/bin/sh
# Usage: sh tests/run.sh      (run from the folder that contains index.html)
set -e
python3 - <<'PY'
import re
s=open('index.html',encoding='utf-8').read()
open('app.js','w',encoding='utf-8').write(re.search(r'<script>(.*)</script>',s,re.S).group(1))
PY
node --check app.js && echo "script syntax: OK"
node tests/static_check.js index.html
node tests/test_logic.js
node tests/test_billing.js
node tests/test_exceptions.js
node tests/test_invoice.js
node tests/test_round7.js
node tests/test_round9.js
node tests/test_round10.js
node tests/test_round11.js
node tests/test_round13.js
node tests/test_round14.js
node tests/test_round15.js
node tests/test_round16.js
node tests/test_round17.js
node tests/test_round18.js
node tests/test_round19.js
node tests/test_round20.js
node tests/test_round21.js
node tests/test_round22.js
node tests/test_round23.js
node tests/test_round24.js
node tests/test_round25.js
node tests/test_round26.js
node tests/test_round27.js
node tests/test_round28.js
node tests/test_round29.js
node tests/test_round30.js
node tests/test_round31.js
node tests/test_round32.js
node tests/test_round33.js
node tests/test_round34.js
node tests/test_round35.js
node tests/test_round36.js
node tests/test_round37.js
node tests/test_round38.js
node tests/test_round39.js
node tests/test_round40.js
node tests/smoke-screens.js
rm -f app.js
echo "ALL CHECKS PASSED"
node tests/test_backup_schedule.js
node tests/test_backup_restore.js
node workers/idp/test/idp.test.mjs
node tests/test_invoice_template.js
node tests/test_photo_reader.js
node tests/test_reader_prompt.js
node workers/billing/test/billing.test.mjs
