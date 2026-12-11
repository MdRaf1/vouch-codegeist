Cases: 40 (20 with a defect, 20 clean)
Defects caught automatically: 12/20 (60%)
False bounces on clean files: 1/20
Needs-review (abstentions): 13/40 (33%)
Wrong reason (failed, but not with the expected code): 0
Per kind: sample 4/8 caught · schedule 5/6 caught · document 3/6 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| TB-C1 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| TB-C3 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| TB-C4 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| TB-C6 | document | clean | pass | review | (none) | PERIOD_UNREAD |
| TB-D1 | document | linked | fail | review | WRONG_ACCOUNT | ACCOUNT_UNREAD, PERIOD_UNREAD |
| TB-D2 | document | linked | fail | fail | WRONG_ENTITY | PERIOD_UNREAD, WRONG_ENTITY |
| TB-D4 | document | complete | fail | fail | PAGES_MISSING | PAGES_MISSING, PERIOD_UNREAD |
| TB-D5 | document | complete | fail | review | MONTHS_MISSING | PERIOD_UNREAD |
| TB-D6 | document | complete | fail | review | PERIOD_SHORT | PERIOD_UNREAD |
| TK-D1 | schedule | source | fail | fail | NO_REPORT | AS_AT_UNREAD, NO_REPORT |
| TK-D3 | schedule | source | fail | fail | SCHEDULE_TB_MISMATCH | REPORT_TB_MISMATCH, SCHEDULE_TB_MISMATCH |
| TK-D4 | schedule | complete | fail | review | BLANK_AMOUNTS | SCHEDULE_UNCONFIRMED |
| TS-C4 | sample | clean | pass | review | (none) | DATE_UNREAD |
| TS-C7 | sample | clean | pass | fail | (none) | AMOUNT_MISMATCH |
| TS-D1 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
| TS-D3 | sample | linked | fail | review | DATE_MISMATCH | DATE_UNREAD |
| TS-D6 | sample | linked | fail | fail | AMOUNT_MISMATCH | AMOUNT_MISMATCH, DATE_UNREAD |
| TS-D7 | sample | complete | fail | review | MISSING_LINES | POSSIBLE_MATCH |
| TS-D8 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
