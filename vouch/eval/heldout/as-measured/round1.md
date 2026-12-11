Cases: 30 (16 with a defect, 14 clean)
Defects caught automatically: 6/16 (38%)
False bounces on clean files: 0/14
Needs-review (abstentions): 19/30 (63%)
Wrong reason (failed, but not with the expected code): 0
Per kind: sample 1/6 caught · schedule 0/5 caught · document 5/5 caught

| Case | Kind | Defect | Expected | Actual | Expected codes | Actual codes |
| --- | --- | --- | --- | --- | --- | --- |
| HK-C1 | schedule | clean | pass | review | (none) | NOT_FOUND_YET |
| HK-C2 | schedule | clean | pass | review | (none) | NOT_FOUND_YET |
| HK-C3 | schedule | clean | pass | review | (none) | NOT_FOUND_YET |
| HK-C4 | schedule | clean | pass | review | (none) | NOT_FOUND_YET |
| HK-D1 | schedule | source | fail | review | NO_REPORT | (none) |
| HK-D2 | schedule | source | fail | review | SCHEDULE_TB_MISMATCH | NOT_FOUND_YET |
| HK-D3 | schedule | linked | fail | review | WRONG_AS_AT | NOT_FOUND_YET |
| HK-D4 | schedule | complete | fail | review | BLANK_AMOUNTS | NOT_FOUND_YET |
| HK-D5 | schedule | source | fail | review | REPORT_TB_MISMATCH | NOT_FOUND_YET |
| HS-C2 | sample | clean | pass | review | (none) | NOT_FOUND_YET, SCANNED_PDF |
| HS-C3 | sample | clean | pass | review | (none) | NOT_FOUND_YET, SCANNED_PDF |
| HS-C4 | sample | clean | pass | review | (none) | AMOUNT_UNREAD, NOT_FOUND_YET, SCANNED_PDF |
| HS-C5 | sample | clean | pass | review | (none) | NOT_FOUND_YET, SCANNED_PDF |
| HS-C6 | sample | clean | pass | review | (none) | NOT_FOUND_YET, SCANNED_PDF |
| HS-D1 | sample | complete | fail | review | MISSING_LINES | NOT_FOUND_YET, SCANNED_PDF |
| HS-D2 | sample | linked | fail | review | AMOUNT_MISMATCH | NOT_FOUND_YET, SCANNED_PDF |
| HS-D4 | sample | complete | fail | review | MISSING_LINES | AMOUNT_UNREAD, NOT_FOUND_YET, SCANNED_PDF |
| HS-D5 | sample | linked | fail | review | AMOUNT_MISMATCH | NOT_FOUND_YET, SCANNED_PDF |
| HS-D6 | sample | linked | fail | review | AMOUNT_MISMATCH | NOT_FOUND_YET, SCANNED_PDF |
