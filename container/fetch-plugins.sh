#!/bin/sh -e
# 文件描述：为给定目录生成Headlamp BBT随附插件。
# 项目名称：Headlamp BBT
# 文件名称：fetch-plugins.sh
# 作者：Codex
# 日期：2026-11-23

# Copyright 2025 The Kubernetes Authors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

DESTDIR=$1

if [ -z "$DESTDIR" ]; then
  echo "Usage: $0 <destdir>"
  exit 1
fi

SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
exec node "$SCRIPT_DIR/../plugins/bbt/bundled/prepare.mjs" "$DESTDIR"
