Cases: 40 (20 with a defect, 20 clean)
Defects caught automatically: 18/20 (90%)
False bounces on clean files: 3/20
Needs-review (abstentions): 4/40 (10%)
Wrong reason (failed, but not with the expected code): 1
Per kind: sample 7/8 caught · schedule 6/6 caught · document 5/6 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| QB-C1 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| QB-C5 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| QB-C6 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| QB-D1 | document | linked | fail | fail | WRONG_ACCOUNT | PERIOD_UNREAD, WRONG_ACCOUNT |
| QB-D2 | document | linked | fail | fail | WRONG_ENTITY | PERIOD_UNREAD, WRONG_ENTITY |
| QB-D3 | document | complete | fail | review | PERIOD_SHORT | PERIOD_UNREAD |
| QB-D4 | document | complete | fail | fail | PAGES_MISSING | PAGES_MISSING, PERIOD_UNREAD |
| QK-C1 | schedule | clean | pass | fail | (none) | SCHEDULE_TB_MISMATCH |
| QK-C4 | schedule | clean | pass | fail | (none) | SCHEDULE_REPORT_MISMATCH |
| QK-D1 | schedule | source | fail | fail | NO_REPORT | AS_AT_UNREAD, NO_REPORT, SCHEDULE_TB_MISMATCH |
| QK-D3 | schedule | source | fail | fail | SCHEDULE_TB_MISMATCH | REPORT_TB_MISMATCH, SCHEDULE_TB_MISMATCH |
| QS-C3 | sample | clean | pass | fail | (none) | MISSING_LINES |
| QS-D6 | sample | linked | fail | fail | AMOUNT_MISMATCH | MISSING_LINES |
