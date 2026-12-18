# Run Studio locally

Studio is a shared environment for humans and agents to develop a benchmark. Start with one fictional task, grade an answer, inspect the miss and revise the task before another attempt.

## Install

Use Python 3.12, Node.js 22 with npm, and Git. Run the commands from the repository root. Initial installation downloads dependencies from the Python and npm registries and the [pinned TrialDesignBench source](https://github.com/BBSW-org/TrialDesignBench/commit/8eb1ba3e3d988e1eb93ebd2bf9f1b9cf8674f634). The workshop and automated checks need no model account, Docker, R or trial downloads.

On macOS or Linux, create the Python environment with

```bash
python3.12 -m venv .venv
. .venv/bin/activate
```

On Windows in PowerShell, use

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

In the activated environment, run

```shell
python -m pip install -r requirements-dev.txt
npm ci
npm run build
python scripts/dev.py --check
```

If PowerShell blocks activation, use `.\.venv\Scripts\python.exe` for each Python command and `npm.cmd` for npm. The check runs the real Python compiler and scorer against a temporary workshop and expects 87.5%. It starts no listening server.

## Explore a disagreement first

Run `python scripts/dev.py --walkthrough` and open the [practice feedback queue](http://127.0.0.1:8767/#feedback). Two fictional agents answer the same questions. A sample reviewer and judge disagree about the explanation of the day 30 boundary. Expand **Source evidence**, compare their verdicts and decide what you would change. Use **Evaluation lab** to compare both attempts. The practice service stores data separately and discards edits on shutdown.

## Try a complete synthetic case

```shell
python scripts/dev.py --demo
```

Open [the VISIT-01 workshop](http://127.0.0.1:8766/#exports/synthetic-visit). This demo creates two approved, fictional questions and a separate temporary database. It ignores API keys inherited from the shell. Stop with Ctrl+C to discard the workshop. A trial you import, a backup you download or a PDF you ask your browser to remember can leave separate copies on your computer.

1. Keep both decisions selected and choose **Build & test task**. In **Agent view** check the two public questions and the source. Give an agent only the public instructions.
2. Open **Test rubric**. Under **Manual scoring**, use fictional answers such as “Yes” for the first question and “Day 29, because both dates are one day from day 28 and ties go to the later day” for the second.
3. Mark the first question's **High** criterion Pass and its **Low** criterion Fail. “Yes” gives the right conclusion but omits the boundary explanation. Mark both criteria on the second question Pass. **Score & save** should report 75% and 100%, with a mean of 87.5%. These marks illustrate the arithmetic and are not measured model performance.
4. Inspect the missed criterion and the saved evidence. Decide whether the answer omitted a requested detail or the prompt needs clarification. To change the task, open **Visit eligibility** in **Decision library**, create a revision, make a targeted edit and submit it. Use a different local reviewer profile to inspect the differences and approve the revision before rebuilding. These profiles simulate roles on one computer.
5. After a public prompt change, collect a new answer. If only the rubric changes, an answer saved through **AI run** can be graded again against the unchanged public task. Manually pasted answers do not qualify for automatic human–judge pairing.

For the synthetic input alone, `python scripts/dev.py --print-demo` prints the generated workspace JSON to stdout. It does not read a saved workspace. The workshop uses real compilation and rubric scoring. It does not execute generated R code or run a Harbor evaluation.

## Keep your work

```shell
python scripts/dev.py
```

Open [the persistent local workspace](http://127.0.0.1:8765/). Set `STUDIO_DATA_DIR` before starting to choose a private data folder outside the repository. Without an override Studio uses the user's local application data directory on Windows, or `~/.local/share/TrialDesignBenchStudio` on macOS and Linux. To change the loopback port, add `--port 8770`. Use one server process per workspace.

- The public checkout includes example study notes. It omits third-party PDFs and full-text caches. Building a source-backed example requires its original text. For a self-contained trial choose **Trial library → Add trial** and upload a permitted public document or paste a complete synthetic source. The portable workshop is ready to build as shipped.
- Keep private rubrics, saved workspaces, model responses and reports out of the repository. Use public documents and synthetic cases only. Run the service on a trusted personal computer.
- Live model calls are optional. Review the content, endpoint and account in the preview before explicitly sending a request. Answering can include the entire source document.
- Rebuild with `npm run build` after frontend changes. Restart the server for Python changes. Save local work before restarting, as model sessions can require sign-in again.

## Verify changes

```shell
npm test
npm run build
python -B -m unittest discover -s tests -p "backend*.py"
python -B scripts/dev.py --check
```

GitHub Actions also runs `node tests/feedback_smoke.cjs` and `node tests/lab_smoke.cjs` with Chrome installed. They exercise a complete review and retest, compare paired ratings, and check desktop and mobile layouts using only synthetic data. Other browser scripts can require a local source document. If a native build fails, confirm that the Python interpreter used to launch Studio is the one that installed `requirements-dev.txt`.
