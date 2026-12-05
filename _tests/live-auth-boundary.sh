#!/usr/bin/env bash
# Live, non-credentialed negative-path smoke only.
# Never send a phone number, login ID, password, user JWT, invite token or API secret.
set -euo pipefail

base="https://yopweozdrvhfiiqohkwe.supabase.co/functions/v1"
trusted="https://sosayouth.github.io"
untrusted="https://untrusted.invalid"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

assert_response() {
  local function_name="$1"
  local scenario="$2"
  local method="$3"
  local expect_status="$4"
  local req_origin="$5"
  local payload="${6-}"
  local headers="$tmpdir/headers"
  local body="$tmpdir/body"
  local status
  local args=(
    --silent --show-error
    --connect-timeout 10 --max-time 25
    --retry 2 --retry-delay 3 --retry-all-errors
    --request "$method"
    --header "Origin: $req_origin"
    --header "Cache-Control: no-cache"
    --dump-header "$headers"
    --output "$body"
    --write-out '%{http_code}'
  )
  if [[ "$method" == "OPTIONS" ]]; then
    args+=(--header "Access-Control-Request-Method: POST" --header "Access-Control-Request-Headers: authorization,content-type")
  elif [[ "$method" == "POST" ]]; then
    args+=(--header "Content-Type: application/json" --data-binary "$payload")
  fi
  status="$(curl "${args[@]}" "$base/$function_name")"
  if [[ "$status" != "$expect_status" ]]; then
    echo "::error:: $function_name [$scenario] expected HTTP $expect_status, received $status"
    exit 1
  fi
  if ! grep -Eiq '^cache-control:[[:space:]]*no-store([[:space:]]|$)' "$headers"; then
    echo "::error:: $function_name [$scenario] missing no-store response header"
    exit 1
  fi
  if [[ "$req_origin" == "$trusted" ]]; then
    if ! grep -Eiq '^access-control-allow-origin:[[:space:]]*https://sosayouth\.github\.io[[:space:]]*$' "$headers"; then
      echo "::error:: $function_name [$scenario] unexpected CORS allow-origin"
      exit 1
    fi
  fi
  if [[ "$method" == "OPTIONS" ]]; then
    if ! grep -Eiq '^access-control-allow-methods:[[:space:]]*POST,[[:space:]]*OPTIONS' "$headers"; then
      echo "::error:: $function_name [$scenario] missing POST/OPTIONS preflight methods"
      exit 1
    fi
  elif grep -Eiq '"(access_token|refresh_token|hashed_token|user_id|email|password)"[[:space:]]*:' "$body"; then
    echo "::error:: $function_name [$scenario] response contains unexpected sensitive data keys"
    exit 1
  fi
  echo "PASS $function_name [$scenario] HTTP $status"
}

for name in practicum-invite practicum-phone-login practicum-observer-login; do
  assert_response "$name" "preflight" OPTIONS 204 "$trusted"
  assert_response "$name" "unsupported method" GET 405 "$trusted"
  assert_response "$name" "invalid json" POST 400 "$trusted" '{not-json'
  assert_response "$name" "unsupported origin" POST 403 "$untrusted" '{}'
  if [[ "$name" == "practicum-invite" ]]; then
    # A missing staff session must never allow privileged link issuance.
    assert_response "$name" "unauthorized link issue" POST 401 "$trusted" '{}'
  else
    # Empty login input must fail before lookup or password verification.
    assert_response "$name" "missing login fields" POST 400 "$trusted" '{}'
  fi
done

echo "PASS: 15 live negative-path checks across three deployed auth functions."
