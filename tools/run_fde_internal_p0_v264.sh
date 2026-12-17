#!/bin/bash
# fde_internal v264 复跑顺序（在仓库根目录执行）
set -e
python3 tools/patch_fde_internal_content_v264.py
node tools/rebalance_quiz_options.cjs js/course_fde_internal_deep.v254.js --write --seed=20261216
python3 tools/patch_fde_internal_quiz_v264.py
node tools/course_content_lint.cjs --course fde_internal --strict
