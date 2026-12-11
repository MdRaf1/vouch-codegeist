Cases: 30 (16 with a defect, 14 clean)
Defects caught automatically: 13/16 (81%)
False bounces on clean files: 0/14
Needs-review (abstentions): 5/30 (17%)
Wrong reason (failed, but not with the expected code): 0
Per kind: sample 5/6 caught · schedule 4/5 caught · document 4/5 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| VB-D2 | document | linked | fail | review | WRONG_ENTITY | ENTITY_UNREAD |
| VK-C1 | schedule | clean | pass | review | (none) | REPORT_RUN_DATE_UNREAD |
| VK-C3 | schedule | clean | pass | review | (none) | ROW_COUNT_DIFFERS |
| VK-C4 | schedule | clean | pass | review | (none) | REPORT_RUN_DATE_UNREAD |
| VK-D1 | schedule | source | fail | fail | NO_SCHEDULE | NO_SCHEDULE, REPORT_RUN_DATE_UNREAD |
| VK-D2 | schedule | source | fail | fail | SCHEDULE_REPORT_MISMATCH | REPORT_RUN_DATE_UNREAD, SCHEDULE_REPORT_MISMATCH |
| VK-D3 | schedule | linked | fail | pass | WRONG_AS_AT | (none) |
| VK-D4 | schedule | complete | fail | fail | BLANK_AMOUNTS | BLANK_AMOUNTS, REPORT_RUN_DATE_UNREAD |
| VK-D5 | schedule | source | fail | fail | SCHEDULE_TB_MISMATCH | REPORT_TOTAL_UNREAD, ROW_COUNT_DIFFERS, SCHEDULE_TB_MISMATCH |
| VS-D5 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
