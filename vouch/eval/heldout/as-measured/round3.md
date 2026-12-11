Cases: 30 (15 with a defect, 15 clean)
Defects caught automatically: 10/15 (67%)
False bounces on clean files: 1/15
Needs-review (abstentions): 8/30 (27%)
Wrong reason (failed, but not with the expected code): 1
Per kind: sample 3/5 caught · schedule 4/5 caught · document 3/5 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| ZB-C1 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| ZB-C2 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| ZB-C3 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| ZB-C4 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| ZB-C5 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| ZB-D1 | document | linked | fail | fail | WRONG_ACCOUNT | PERIOD_UNREAD, WRONG_ACCOUNT |
| ZB-D2 | document | complete | fail | review | PERIOD_SHORT | PERIOD_UNREAD |
| ZB-D3 | document | complete | fail | fail | PAGES_MISSING | PAGES_MISSING, PERIOD_UNREAD |
| ZB-D4 | document | complete | fail | review | MONTHS_MISSING | PERIOD_UNREAD |
| ZB-D5 | document | linked | fail | fail | WRONG_ENTITY | PERIOD_UNREAD, WRONG_ENTITY |
| ZK-C2 | schedule | clean | pass | fail | (none) | SCHEDULE_TB_MISMATCH |
| ZK-D1 | schedule | linked | fail | fail | WRONG_AS_AT | SCHEDULE_TB_MISMATCH |
| ZK-D3 | schedule | complete | fail | fail | BLANK_AMOUNTS | BLANK_AMOUNTS, SCHEDULE_TB_MISMATCH |
| ZK-D4 | schedule | source | fail | fail | SCHEDULE_TB_MISMATCH | REPORT_TB_MISMATCH, SCHEDULE_TB_MISMATCH |
| ZS-D3 | sample | linked | fail | pass | DATE_MISMATCH | (none) |
| ZS-D5 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
