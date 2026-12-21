# Private transport for r_verify.py. Only allowlisted field names and numeric values arrive here.
# One-sided tests, event information D * r/(1+r)^2, HR < margin in the favorable direction.
options(warn = 2)
lines <- readLines(file("stdin"), warn = FALSE)
uses_gs <- any(grepl("^(gs_|lf_)", lines))
library_version <- "-"
if (uses_gs) {
  if (!suppressWarnings(requireNamespace("gsDesign", quietly = TRUE))) quit(status = 42)
  library_version <- as.character(packageVersion("gsDesign"))
}
cat(as.character(getRversion()), "\t", library_version, "\n", sep = "")

calculate <- function(line) {
  parts <- strsplit(line, "\t", fixed = TRUE)[[1]]
  method <- parts[1]
  fields <- strsplit(parts[-1], "=", fixed = TRUE)
  x <- lapply(fields, function(pair) as.numeric(strsplit(pair[2], ",", fixed = TRUE)[[1]]))
  names(x) <- vapply(fields, "[", "", 1)
  if (method == "alpha_sum") return(sum(x$alphas))
  if (method == "nominal_p") return(pnorm(-x$z))
  if (method == "hsd_alpha") {
    f <- if (x$gamma == 0) x$fraction else expm1(-x$gamma * x$fraction) / expm1(-x$gamma)
    return(x$alpha * f)
  }
  if (method == "expected_events" || startsWith(method, "lf_")) {
    control <- log(2) / x$median_control_months
    loss <- -log1p(-x$dropout_per_year) / 12
    accrual <- x$accrual_months
    if (method == "expected_events") {
      events_in_arm <- function(hazard) {
        rate <- hazard + loss
        # A calendar look can precede full accrual. Participants not yet enrolled contribute zero.
        end <- min(accrual, x$analysis_months)
        probability <- function(entry) {
          hazard / rate * -expm1(-rate * (x$analysis_months - entry))
        }
        x$n_per_arm * x$prevalence * integrate(probability, 0, end)$value / accrual
      }
      return(events_in_arm(control) + events_in_arm(control * x$hr))
    }
  }
  info <- function(events) events * x$ratio / (1 + x$ratio)^2
  bound <- function(z, events) x$margin * exp(-z / sqrt(info(events)))
  fixed <- function() ((qnorm(x$alpha, lower.tail = FALSE) + qnorm(x$power)) /
                        log(x$margin / x$hr))^2 / info(1)
  if (method == "hr_bound") return(bound(x$z, x$events))
  if (method == "schoenfeld_events") return(fixed())
  if (method == "schoenfeld_events_ceiling") return(ceiling(fixed()))
  if (method == "schoenfeld_power") {
    return(pnorm(log(x$margin / x$hr) * sqrt(info(x$events)) + qnorm(x$alpha)))
  }

  spend <- switch(as.integer(x$spending),
                  gsDesign::sfHSD, gsDesign::sfLDOF, gsDesign::sfLDPocock)
  plan <- list(k = length(x$timing), test.type = 1, alpha = x$alpha,
               timing = x$timing, usTime = x$spending_time, sfu = spend)
  if (x$spending == 1) plan$sfupar <- x$gamma
  i <- x$look
  if (startsWith(method, "lf_")) {
    design <- do.call(gsDesign::gsSurv, c(plan, list(
      beta = 1 - x$power, lambdaC = control, hr = x$hr, eta = loss,
      gamma = x$n_total / accrual, R = accrual, T = accrual + x$followup_months,
      minfup = x$followup_months, ratio = x$ratio, method = "LachinFoulkes"
    )))
    return(switch(method,
                  lf_events = (design$eDC + design$eDE)[i],
                  lf_subjects = (design$eNC + design$eNE)[i],
                  lf_months = design$T[i]))
  }
  if (method == "gs_events") {
    design <- do.call(gsDesign::gsDesign, c(plan, list(n.fix = fixed(), beta = 1 - x$power)))
    return(design$n.I[i])
  }
  design <- do.call(gsDesign::gsDesign, plan)
  z <- design$upper$bound
  if (method == "gs_power") {
    probabilities <- gsDesign::gsProbability(
      k = plan$k, theta = log(x$margin / x$hr), n.I = info(x$events * x$timing),
      a = rep(-20, plan$k), b = z
    )
    return(sum(probabilities$upper$prob[seq_len(i), 1]))
  }
  switch(method, gs_z = z[i], gs_p = pnorm(-z[i]),
         gs_alpha = sum(design$upper$prob[seq_len(i), 1]),
         gs_hr_bound = bound(z[i], x$events * x$timing[i]),
         stop("Unsupported method"))
}

for (line in lines) {
  value <- calculate(line)
  stopifnot(length(value) == 1L, is.finite(value))
  cat(sprintf("%.17g\n", value))
}
