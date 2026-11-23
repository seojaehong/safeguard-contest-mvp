#!/usr/bin/env bash
# 로컬 E2E 스택 내리기(컨테이너·네트워크). 저장 파일(artifacts/risk-ledger-local/storage)은 남긴다.
export MSYS_NO_PATHCONV=1
docker rm -f ra-local-db ra-local-rest > /dev/null 2>&1
docker network rm ra-local-net > /dev/null 2>&1
echo STACK_DOWN
