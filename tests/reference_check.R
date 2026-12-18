# Developer-only arithmetic fixture. Uses only synthetic constants and base R.
# The benchmark never passes user or model code to this file.
# Rule for this fixture: baseline is day 1. Use the last eligible scan strictly
# before a new therapy. A same-day scan is ineligible.

last_scan_day <- function(baseline, scans, therapy) {
  eligible <- scans[scans >= baseline & scans < therapy]
  if (!length(eligible)) return(NA_integer_)
  as.integer(max(eligible) - baseline) + 1L
}

origin <- as.Date("2025-01-01")
scans <- origin + c(0, 41, 59)
stopifnot(
  identical(last_scan_day(origin, scans, origin + 59), 42L),
  identical(last_scan_day(origin, scans, origin + 60), 60L),
  is.na(last_scan_day(origin, scans, origin))
)
cat("Synthetic reference calculation passed.\n")
