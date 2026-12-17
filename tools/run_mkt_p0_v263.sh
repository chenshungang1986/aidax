#!/bin/bash
# mkt_deep v263 复跑顺序（在仓库根目录执行）
set -e
python3 tools/patch_mkt_p0_v263.py
node tools/rebalance_quiz_options.cjs js/course_mkt_deep.v9.js --write --seed=20261216
python3 tools/patch_mkt_c4_post_v263.py
node tools/course_content_lint.cjs --course mkt_deep --strict
