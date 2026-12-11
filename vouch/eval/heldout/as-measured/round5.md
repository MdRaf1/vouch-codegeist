Cases: 40 (20 with a defect, 20 clean)
Defects caught automatically: 14/20 (70%)
False bounces on clean files: 2/20
Needs-review (abstentions): 5/40 (13%)
Wrong reason (failed, but not with the expected code): 1
Per kind: sample 6/8 caught · schedule 3/6 caught · document 5/6 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| RB-D4 | document | complete | fail | pass | PAGES_MISSING | (none) |
| RK-C1 | schedule | clean | pass | fail | (none) | SCHEDULE_TB_MISMATCH |
| RK-C5 | schedule | clean | pass | fail | (none) | SCHEDULE_REPORT_MISMATCH |
| RK-D3 | schedule | source | fail | fail | SCHEDULE_TB_MISMATCH | REPORT_TOTAL_UNREAD, SCHEDULE_TB_MISMATCH |
| RK-D4 | schedule | complete | fail | pass | BLANK_AMOUNTS | (none) |
| RK-D5 | schedule | source | fail | fail | NO_SCHEDULE | NO_REPORT |
| RK-D6 | schedule | source | fail | review | SCHEDULE_REPORT_MISMATCH | REPORT_TOTAL_UNREAD |
| RS-C3 | sample | clean | pass | review | (none) | AMOUNT_UNREAD |
| RS-C8 | sample | clean | pass | review | (none) | AMOUNT_UNREAD |
| RS-D1 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
| RS-D6 | sample | linked | fail | review | AMOUNT_MISMATCH | AMOUNT_UNREAD |
