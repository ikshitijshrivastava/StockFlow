#!/bin/sh
# Builds and publishes one customer's copy of StockBill to Cloudflare Pages (free).
# Run on a laptop, from the folder that contains index.html and build.js.
#
#   sh scripts/new-customer.sh "Sri Solar Traders" sri-solar
#
# First time only: npx wrangler login   (opens a browser to sign in to Cloudflare)
set -e
NAME="$1"
SLUG="$2"
if [ -z "$NAME" ] || [ -z "$SLUG" ]; then
  echo 'Usage: sh scripts/new-customer.sh "Customer name" web-address'
  exit 1
fi
case "$SLUG" in
  ""|-*|*-|*[!a-z0-9-]*) echo "Web address: lowercase letters, digits and hyphens only (no leading or trailing hyphen)."; exit 1 ;;
esac
if [ "${#SLUG}" -lt 3 ] || [ "${#SLUG}" -gt 40 ]; then
  echo "Web address must be 3 to 40 characters."; exit 1
fi

# 1. Build this customer's copy (page title, browser and installed-app name)
APP_NAME="$NAME" node build.js

# 2. Create the Pages project the first time (fails harmlessly if it exists)
npx wrangler pages project create "$SLUG" --production-branch main || echo "(project $SLUG already exists; publishing an update)"

# 3. Publish the built copy
npx wrangler pages deploy dist --project-name "$SLUG" --branch main

echo ""
echo "Live at: https://$SLUG.pages.dev"
echo "Now add $SLUG.pages.dev under Firebase > Authentication > Settings > Authorized domains."
