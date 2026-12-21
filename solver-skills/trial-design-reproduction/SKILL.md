---
name: trial-design-reproduction
description: Reproduce a prespecified statistical design from a supplied protocol or SAP with traceable inputs and deterministic R. Use for closed-book extraction and numerical checks, excluding new design recommendations.
---

# Reproduce a study design

Trace each requested quantity to a definition before computing anything. When a numerical target is already printed, keep that value for comparison and derive the requested estimate from the underlying assumptions.

## Recover the specification

- Search the analysis definition, design rationale and amendments. Pair each value with a unit, treatment order, analysis set and physical page. Distinguish an effect ratio from its reciprocal.
- Tag each quantity as directly reported, derived, or an assumption supplied by the task. If a required assumption is missing, state the limitation instead of substituting trial-specific knowledge.
- For branching procedures, check the condition and applicable analysis before selecting the formula. Distinguish a fixed design from a design with interim looks.

## Reconstruct and cross-check

- Translate the stated alternative, null, allocation and tail convention to a single scale. Keep calendar projections, information requirements and enrollment targets separate.
- Implement the specified analysis in base R using explicit arguments. Preserve full precision until the requested reporting step. Where possible, invert the calculation at the independent planned target to check the original inputs.
- Print labelled inputs, the method and formula, and numerical results with units. Use only deterministic calculations and local functions. Identify the origin of discrepancies instead of silently substituting a printed target.
- Reconcile each reported quantity with the code and match each required output field exactly. Do not claim a script ran unless execution was observed.
