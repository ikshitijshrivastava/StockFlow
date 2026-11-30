#!/bin/sh
# One-step check of the photo and PDF reading service. Run it after every deployment.
# Usage: sh scripts/check-reader.sh https://stockflow.<your-name>.workers.dev https://shreesolar.pages.dev
READER="$1"; SHOP="$2"
if [ -z "$READER" ] || [ -z "$SHOP" ]; then
  echo "Usage: sh scripts/check-reader.sh <reader address> <shop address>"; exit 2
fi
READER=$(echo "$READER" | sed 's:/*$::')
echo "1. Is the reader running?"
BODY=$(curl -s -H "Origin: $SHOP" "$READER/v1/health")
if [ -z "$BODY" ]; then echo "   FAIL: no reply from $READER. Check the address and that the Worker is deployed."; exit 1; fi
case "$BODY" in *stockbill-idp*) echo "   PASS: reader is running";; *) echo "   FAIL: unexpected reply: $BODY"; echo "   Redeploy the reader from the latest zip."; exit 1;; esac
echo "2. Where does it get its list of allowed shop addresses?"
case "$BODY" in
  *'"addressListFrom":"database"'*) echo "   PASS: read from the database (the list the platform owner saves)";;
  *) echo "   FAIL: read from the backup list in wrangler.toml, not the database."
     echo "   Check FIREBASE_API_KEY and PROJECT_ID in workers/idp/wrangler.toml, then redeploy.";;
esac
echo "3. Is the shop address allowed?"
case "$BODY" in
  *'"originAllowed":true'*) echo "   PASS: $SHOP may use the reader";;
  *) echo "   FAIL: $SHOP is not allowed. The platform owner adds it under Organisations, then waits five minutes.";;
esac
