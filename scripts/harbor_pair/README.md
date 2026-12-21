# Studio paired Harbor runner

This Linux CLI runs two trials of one public task in Harbor 0.23.0. The control receives only the instruction. Harbor injects a local `SKILL.md` into the other sandbox using the agent's `skills` setting. The external solver adapter checks the installed file against its original SHA-256 before passing its contents to that solver. Each trial receives its own answer.

The score here is **execution only**. It is separate from the blind rubric score and from an official TrialDesignBench submission. External solvers are outside the container. Their identities, model settings, use of the skill and closed-book compliance cannot be certified by the runner.

## Set up the Studio runtime on Windows

Use a dedicated **WSL2 Ubuntu 24.04 x86-64** distribution with root as its default user. The Studio launcher uses that distribution's default user to access a private Docker socket. Install `uv` and Python 3.12 inside WSL first. Setup needs access to PyPI and the Ubuntu repositories including Universe. From the trusted Studio checkout in PowerShell, run once

```powershell
$env:STUDIO_HARBOR_WSL = "Ubuntu-24.04"
wsl.exe --distribution $env:STUDIO_HARBOR_WSL --exec /bin/bash scripts/setup_harbor_runtime.sh
```

Use your distribution name if different and set the same variable before starting Studio. The script creates a new root-only `/opt/tdb-harbor-studio`, installs Harbor 0.23.0 in its own virtual environment and unpacks Docker and Compose locally. It builds `tdb-studio-r:2` with base R 4.3.3 and checks Python and R as an unprivileged user without networking. Expect the R check to print `1.281552`. Docker Desktop and system packages remain unchanged.

Setup refuses to overwrite an existing directory. If it fails, inspect the output and the private `daemon.log` before retrying in a fresh distribution. Studio starts the private daemon on demand after WSL restarts. Keep the runtime's `jobs/` directory private. The direct CLI below requires a shell with the desired Python environment, Docker socket and image already selected.

## Live exchange

Run as a module from the Studio repository root under Linux or WSL. Install `harbor==0.23.0` in a dedicated Python 3.12 environment. Use a local Docker Engine with Compose v2. A trusted Linux image needs a shell, coreutils, tar, Python 3.10+ and base R. Keep all private inputs and jobs outside the source tree.

```sh
work=$(mktemp -d)
mkdir "$work/exchange"
python -m scripts.harbor_pair --input /private/pair.json \
  --output "$work/report.json" --image tdb-studio-r:2 \
  --exchange "$work/exchange"
```

Supply an input object with `instruction`, `promptId`, `skillText` and optional `runId`. The instruction contains the allowed source and one public question with its answer fields empty. Keep rubric data, review notes and secrets out of all fields.

- Wait for `control-request.json` and `skill-request.json` under the exchange directory. Route each file to a separate fresh solver context with matching settings. Do not give a solver access to the whole directory.
- Return `control-answer.json` and `skill-answer.json`, each with `output` holding the original TDB JSON object and `code` holding the R source. Write each to a temporary file and atomically rename it after completion. Each agent waits up to 15 minutes.
- For replay of existing answers omit `--exchange` and include the same two answer objects under top-level `control` and `skill` keys. This tests execution only. Replaying past answers does not establish which instructions the solvers saw.
- For diagnosis, `--jobs-dir` accepts a new private Linux directory. Otherwise task and job files are temporary. Treat reports, logs, answers and exchange files as private. The caller manages deletion of any retained files.

## Replay an API workflow

For an existing scored pair, Studio can launch one additional trial with the original public task and a new submission. Only this trial runs. The API workflow itself runs separately from Harbor. To run the single-trial verifier directly, supply `instruction`, `promptId`, optional `runId` and a single `workflow` object containing `output` and `code`. Omit all skill files, model receipts, previous answers and private grading data.

```sh
work=$(mktemp -d)
python -m scripts.harbor_pair --single --input /private/workflow.json \
  --output "$work/report.json" --image tdb-studio-r:2
```

Studio matches the frozen protocol, original image ID, submitted artifacts and six ordered browser receipts. The final response digest covers the submitted content and code. Browser receipts do not authenticate the model or certify closed-book behavior. A valid failed R check records zero execution reward and still permits blind text grading. An infrastructure error or mismatched trial blocks comparison. The original pair and each independent attempt keep separate, immutable results.

## Execution check

Both arms use the same locally tagged image, a dedicated Docker container with networking disabled in Compose, and only Harbor's scratch log mounts. The verifier runs `Rscript --vanilla output.R` twice from `/app` using separate unprivileged identities with bounded resources. The scripts receive no API credentials. The expected artifact is a completed single-question TDB output and nonempty, byte-identical stdout up to 16 KiB across runs, including numeric text for derivations. An execution reward of one means these checks passed. Numerical and scientific correctness require separate grading. A trial with status `error` has no valid measured reward and must be excluded from comparisons.
