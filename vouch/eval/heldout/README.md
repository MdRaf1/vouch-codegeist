# Sealed held-out evaluation sets

Six rounds of cases written by the project lead in layouts the parsers were not built against.
The builder never saw these files while they were held out. Each round was run once on the code
as it stood (results in `as-measured/`); its failure classes were then fixed with the builder's own
fixtures, and the next round used new layouts. Round 6 was the final measurement.

- `round1/` … `round6/`: one folder per case (`case.json` plus the files), same format as `../cases`.
- `generators/`: the Python scripts (reportlab, openpyxl) that produced each round.
- `as-measured/`: the eval output when each round was first run, before any fix it triggered.

Reproduce on the current code:

    cd vouch
    npm run eval -- --dir eval/heldout/round6

Every company, bank and person in these files is fictional.
