# Independent numerical verification in R

Use this private check before proposing a numerical criterion and again after a revision changes the inputs. The reviewer transcribes the design inputs from the cited protocol. The expected value and absolute tolerance come from the proposed scoring rule. The Python runner sends only method names, known parameter names and numbers to the packaged R routines. Python compares the result returned by each method without additional rounding.

## Run a check

Install the Python package as described in its [README](README.md). Make `Rscript` available on PATH. Base R suffices for the fixed-design and projection routines. The optional `gs_` and `lf_` methods need the [gsDesign package](https://cran.r-project.org/package=gsDesign). The runner never installs dependencies.

Save a private JSON array as `checks.json`. This fictional example uses a one-sided test and equal allocation.

```json
[
  {
    "id": "P-001:events",
    "method": "schoenfeld_events",
    "inputs": {"alpha": 0.025, "power": 0.9, "hr": 0.75, "ratio": 1, "margin": 1},
    "source": "Fictional protocol v1, p.12, Table 2",
    "expected": 508,
    "tolerance": 0.5,
    "unit": "events"
  }
]
```

```shell
python -m tdb_assist.r_verify checks.json > verification.json
```

The unrounded result is approximately 507.8443 events. The signed difference from 508 is about −0.1557, within 0.5 events. Exit code 0 means all supplied checks passed, 1 means at least one missed its tolerance and 2 means the request or runtime failed. Treat a missing report as unverified. Each batch takes 1–64 uniquely named checks. Use a question ID and a stable criterion name for each one.

In Python, call `verify_r(checks)` from `tdb_assist.r_verify`. The report includes inputs, units, source locators, method, actual result, signed difference and status for each check. It also records R and optional gsDesign versions and SHA-256 digests of the input and bundled script. `validate_report(report)` checks internal consistency against this installation. Recompute from the original checks to establish provenance. Keep the checks, report, pinned document manifest and any case-specific verification script together, outside the public question file.

## Inputs and units

All inputs are required. Use probability fractions (0.025 for 2.5%), one-sided alpha, study months and a favorable hazard ratio below the null margin. Use `margin=1` for superiority and the documented HR margin for noninferiority. `ratio` is experimental to control allocation. Confirm each assumption independently. Leave unsupported numerical claims out of the benchmark.

| Method | Unit | Inputs |
| --- | --- | --- |
| `alpha_sum` | `probability` | `alphas`, a vector of allocations for one scenario |
| `hsd_alpha` | `probability` | `alpha, fraction, gamma` for cumulative Hwang–Shih–DeCani spending |
| `nominal_p` | `probability` | `z` for the upper-tail probability |
| `hr_bound` | `HR` | `z, events, margin, ratio` |
| `schoenfeld_events` | `events` | `alpha, power, hr, margin, ratio` |
| `schoenfeld_events_ceiling` | `events` | `alpha, power, hr, margin, ratio` |
| `schoenfeld_power` | `probability` | `alpha, events, hr, margin, ratio` |
| `expected_events` | `events` | `n_per_arm, median_control_months, hr, dropout_per_year, accrual_months, analysis_months, prevalence` |

Use `schoenfeld_events` for the unrounded fixed-design count. When the scoring rule explicitly requires rounding up, use `schoenfeld_events_ceiling` with a whole-number target and tolerance 0 for an exact check. R applies `ceiling()` to the full-precision count before comparison. For example, 399.4 gives 400 and 400.1 gives 401. A ±0.5 tolerance around 400 on the raw count would reject the first value and accept the second. Record both checks under distinct IDs if the rubric grades both steps.

The event projection uses equal planned arm sizes, uniform accrual, exponential survival and an independent exponential dropout hazard. The analysis month is measured from accrual start. Participants who have yet to enroll contribute zero. The fixed-design methods use event information equal to `events × ratio / (1 + ratio)²`.

## Sequential and survival checks

Each of these checks takes the following common inputs plus the fields in the table. The first vector defines information fractions. The second defines the spending clock and can contain calendar fractions if the protocol specifies that convention.

```json
{"alpha": 0.025, "timing": [0.5, 1], "spending_time": [0.5, 1], "spending": "hsd", "gamma": -4, "look": 2}
```

Both vectors must be strictly increasing, have the same length (2–10) and end at 1. Look numbers start at 1. Use `hsd` with `gamma`, or `ldof` or `ldpocock` without `gamma`. Enter events for the two arms being compared. The final planned count is multiplied by the information fraction at each look.

| Method | Unit | Further inputs |
| --- | --- | --- |
| `gs_z` | `Z` | None |
| `gs_p`, `gs_alpha` | `probability` | None. These give nominal p and cumulative alpha respectively. |
| `gs_hr_bound` | `HR` | `events, margin, ratio` |
| `gs_power` | `probability` | `events, hr, margin, ratio` for cumulative power |
| `gs_events` | `events` | `power, hr, margin, ratio` for Schoenfeld with sequential inflation |
| `lf_events`, `lf_subjects`, `lf_months` | `events`, `subjects`, `months` respectively | `power, hr, ratio, median_control_months, dropout_per_year, accrual_months, followup_months, n_total` |

The sequential routines call [gsDesign](https://keaven.github.io/gsDesign/reference/gsDesign.html) with one upper efficacy boundary and [gsProbability](https://keaven.github.io/gsDesign/reference/gsProbability.html) for crossing probabilities. The Lachin–Foulkes routines call [gsSurv](https://keaven.github.io/gsDesign/reference/gsSurv.html) for superiority with uniform accrual at `n_total / accrual_months`, exponential survival and independent dropout. The returned enrollment is the design solution. The calculation uses the supplied N to specify an enrollment rate.

## Scope of a pass

Verify the source locator, version, choice of method, amount of rounding, comparison population and coverage of every graded number. A passing arithmetic result cannot establish those facts. If an assumption, method, adaptation or spending rule falls outside the supported set, request a separate, independently checked analysis. Never copy candidate code into the runner. Keep private verification inputs and results out of the solving agent's task.
