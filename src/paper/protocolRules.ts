import { topics } from '../guided/studySet'

// These are recognition rules, not a study inventory. Only a matching Protocol
// passage creates a point. Each scored match also requires a relevant task.
type Signal = [title: string, passage: RegExp | RegExp[], task: RegExp, scored: RegExp, possible?: RegExp]
const [endpoints, multiplicity, interim, power, other] = topics

export const protocolRules: Record<string, Signal[]> = {
  [endpoints]: [
    [
      'Primary efficacy endpoint and analysis set',
      /primary efficacy endpoint is .{1,80} (?:analysis set|population)\b/i,
      /primary (?:efficacy )?endpoint/i,
      /primary (?:efficacy )?(?:endpoint|analysis set)/i,
    ],
    [
      'Primary outcome and assessment time',
      /primary outcome is .{3,120} (?:at|after|by) .{1,70}?\./i,
      /primary outcome/i,
      /primary outcome|time point|assess(?:ed|ment) at/i,
      /primary outcome/i,
    ],
    [
      'Definition of overall survival',
      /(?:OS is defined as |OS [–-] defined as )?(?:the )?time from (?:the date of )?randomization (?:until|to) (?:the date of )?death due to any cause/i,
      /\bOS\b|overall survival|primary (?:efficacy )?endpoint/i,
      /(?:OS|survival).{0,85}(?:to death|death due to any cause)/i,
    ],
    [
      'OS censoring when death is not documented',
      /(?:In the absence of death|Subjects without documented death).{1,96}censored/i,
      /\bOS\b|overall survival|absence of death/i,
      /censor.{0,100}(?:last known|alive|contact|cut-?off)/i,
      /(?:OS|overall survival).{0,60}censor/i,
    ],
    [
      'OS comparison by stratified log-rank test',
      /OS will be compared .{1,96}stratified log[- ]rank/i,
      /\bOS\b|overall survival/i,
      /stratified log[- ]rank/i,
    ],
    [
      'OS hazard ratio and confidence interval',
      /hazard ratio \(HR\) of OS.{0,100}95% CI/i,
      /\bOS\b|overall survival/i,
      /(?:HR|hazard ratio).{0,80}(?:95%|confidence interval)/i,
    ],
    [
      'Per-protocol sensitivity analysis',
      /(?:per[ -]protocol (?:analysis set|population)).{1,80}sensitivity analysis/i,
      /sensitivity|per[ -]protocol/i,
      /per[ -]protocol|\bPP\b/i,
      /per[ -]protocol/i,
    ],
    [
      'PFS assessment method and assessor',
      /PFS based on assessment by .{1,50}RECIST/i,
      /\bPFS\b/i,
      /investigator.assessed|assess.{0,30}RECIST/i,
    ],
    [
      'PFS censoring after loss to follow-up',
      /lost to follow.up.{0,90}(?:progression|progression.free).{0,80}censor/i,
      /\bPFS\b|progression.free/i,
      /(?:loss|lost) to follow.up/i,
    ],
    [
      'PFS censoring before a new anticancer therapy',
      /(?:start to receive|initiat\w*) new anti-?cancer therapy.{0,90}censor/i,
      /\bPFS\b|progression.free/i,
      /(?:new|subsequent) anti-?cancer (?:therapy|treatment)/i,
    ],
    [
      'PFS sensitivity analysis after missed assessments',
      /censors? at the last disease assessment.{0,150}missed disease assessment/i,
      /missed (?:disease )?assessment/i,
      /missed (?:disease )?assessment/i,
    ],
    [
      'ORR eligibility and confirmation of response',
      /ORR is defined as .{1,110}?\. Responses are based on confirmed assessments/i,
      /\bORR\b|objective response rate/i,
      /(?:ORR|responder).{0,105}confirm|confirm.{0,105}(?:ORR|responder)/i,
    ],
    [
      'Eligibility for DOR analysis',
      /(?:subjects|patients) who demonstrated confirmed.{1,48}DOR is defined as the time from first/i,
      /\bDOR\b|duration of response/i,
      /(?:includ|eligib|qualif).{0,65}DOR|DOR.{0,40}(?:eligib|inclus)/i,
    ],
    [
      'DOR start and end dates',
      /DOR is defined as the time from first.{1,100}(?:death|progression)/i,
      /\bDOR\b|duration of response/i,
      /DOR.{0,55}(?:start|first|ending)|first.{0,65}DOR/i,
    ],
    [
      'DOR censoring without progression or death',
      /DOR for (?:subjects|patients) who have not progressed.{1,96}censor/i,
      /\bDOR\b|duration of response/i,
      /censor.{0,70}(?:last|tumor)|DOR.{0,40}censor/i,
      /(?:DOR|duration of response).{0,55}censor/i,
    ],
    [
      'ORR comparison and confidence intervals',
      /(?:CMH|Cochran.Mantel.Haenszel).{1,240}\bORR\b.{1,160}Clopper.Pearson/i,
      /\bORR\b|objective response rate/i,
      /CMH|Cochran.Mantel.Haenszel|Clopper.Pearson/i,
    ],
    [
      'Best overall response without a post-baseline assessment',
      /no post.baseline response assessment.{1,100}(?:non.responders|BOR)/i,
      /\bBOR\b|best overall response/i,
      /post.baseline|non.responder/i,
    ],
  ],
  [multiplicity]: [
    [
      'Gatekeeping for the key secondary endpoint',
      /(?:If the null hypothesis.{1,120}key secondary endpoint will be tested sequentially|secondary endpoint is tested only after the primary test succeeds)/i,
      /multiplicity|hierarchy|secondary endpoint/i,
      /gatekeep|sequential|only (?:if|after)/i,
      /testing hierarchy|secondary endpoint/i,
    ],
    [
      'Familywise type I error control',
      /family.?wise type I error.{0,80}controlled.{0,50}(?:0\.\d+|\d+%)/i,
      /multiplicity|family.?wise|type I error/i,
      /family.?wise|FWER/i,
    ],
    [
      'Initial alpha allocation and rollover between PFS and OS',
      /type I error allocated to PFS.{0,100}rollover to OS.{1,150}rollover to PFS/i,
      /rollover|reallocat|initial (?:alpha|α)|split/i,
      /rollover|reallocat|alpha.{0,30}(?:PFS|OS)/i,
    ],
    [
      'Alpha spending and interim efficacy boundaries',
      /Lan.DeMets.{0,45}spending function.{0,100}interim analysis/i,
      /spending|boundar/i,
      /Lan.DeMets|Brien.Fleming|spending|boundary/i,
    ],
    [
      'Conditions for formal ORR testing',
      /When both PFS and OS tests are significant.{0,80}ORR test/i,
      /ORR (?:test|p.value)|test.{0,20}ORR/i,
      /(?:ORR|testing).{0,70}(?:both primary|not significant|both PFS)/i,
    ],
    [
      'Which ORR p-value applies after delayed success',
      /p.value of the ORR test from IA1.{0,145}later time/i,
      /ORR.{0,40}p.value/i,
      /(?:IA1.{0,30}ORR p.value|ORR p.value.{0,35}IA1)/i,
    ],
  ],
  [interim]: [
    [
      'IA1 timing and enrollment requirement',
      /first interim analysis.{1,140}enrollment is complete.{1,65}events/i,
      /(?:IA1|first interim).{0,50}(?:timing|trigger|event count)/i,
      /(?:enrollment|events|trigger)/i,
    ],
    [
      'Event trigger for IA2',
      /second interim analysis.{1,130}after approximately \d+ PFS events/i,
      /(?:IA2|second interim).{0,60}(?:timing|trigger|events)/i,
      /(?:IA2|second interim).{0,90}(?:PFS events|trigger)|PFS events.{0,40}IA2/i,
    ],
    [
      'Which endpoint is final at IA2',
      /second interim analysis.{0,60}final analysis for PFS.{1,185}interim analysis of OS/i,
      /(?:IA2|second interim)/i,
      /(?:PFS|OS).{1,38}IA2.{1,20}(?:interim|final)/i,
    ],
    [
      'Event trigger for the final OS analysis',
      /final analysis \(FA\) will evaluate OS.{0,80}\d+ deaths/i,
      /final (?:OS )?analysis|final OS|\bFA\b/i,
      /deaths|OS events/i,
    ],
    [
      'Early stopping and oversight committee review',
      /[Dd]ecisions to stop the trial early.{0,120}committee/i,
      /stop.{0,20}early|early stop/i,
      /committee|\bDMC\b/i,
    ],
  ],
  [power]: [
    [
      'Planned enrollment and allocation ratio',
      [
        /Enrollment of \d+ (?:subjects|patients).{1,80}\d+\s*:\s*\d+ ratio/i,
        /\d+ (?:patients|subjects) will be enrolled and randomized in a \d+\s*:\s*\d+ ratio/i,
        /plans \d+ participants.{1,55}equal allocation/i,
      ],
      /sample size|enrollment|allocation|randomi[sz]ation ratio/i,
      /(?:planned|enrolled|patients|subjects|participants).{0,60}\d+\s*:\s*\d+|equal allocation/i,
    ],
    [
      'Target hazard ratio for the power calculation',
      /Assuming (?:OS.)?HR is .{1,250}power of \d+% with a one.sided alpha/i,
      /sample size|target (?:HR|hazard ratio)|power/i,
      /(?:target|assumed) (?:HR|hazard ratio)/i,
    ],
    [
      'Planned power and one-sided alpha',
      /power of \d+% with a one.sided alpha of \d/i,
      /sample size|power/i,
      /power (?:=|of|is) \d/i,
    ],
    [
      'Dropout assumption for the OS design',
      /(?:OS.HR.{1,100}dropout rate of \d+% per year|dropout rate assumed for OS is .{1,12}per month)/i,
      /sample size|dropout/i,
      /dropout rate.{0,30}(?:year|month)/i,
    ],
    [
      'Target event count for the primary analysis',
      /primary analysis once the targeted event number.{1,60}is reached/i,
      /primary analysis timing|target event|sample size calculation/i,
      /deaths.{0,40}(?:trigger|target)|(?:trigger|target).{0,50}deaths/i,
    ],
    [
      'Projected calendar time to reach the event target',
      /to accumulate approximately \d+ deaths.{0,115}months after the first patient/i,
      /(?:timing|calendar|months)/i,
      /months after the first|calendar time|time (?:to|until).{0,30}deaths/i,
      /primary analysis timing/i,
    ],
    [
      'PFS power under alternative alpha levels',
      /With \d+ PFS events at IA2.{1,100}power.{1,110}power/i,
      /(?:PFS|progression.free).{0,60}power|power.{0,60}PFS/i,
      /PFS|alpha|power/i,
    ],
    [
      'OS power at the final analysis',
      /With \d+ deaths at FA.{1,100}power.{1,110}power/i,
      /(?:\bOS\b|overall survival).{0,60}power|power.{0,60}\bOS\b/i,
      /power|deaths/i,
    ],
    [
      'Control-arm response assumption for ORR power',
      /power to detect an ORR difference.{1,90}response rate in the control group/i,
      /ORR|objective response rate/i,
      /ORR.{0,70}(?:vs|versus|control)|control.{0,45}(?:response rate|ORR)/i,
    ],
    [
      'Protocol-reported ORR power at the original effect size',
      /sample size of \d+ yields .{1,35}power to detect an ORR difference/i,
      /ORR|objective response rate/i,
      /(?:original|protocol|reported).{0,45}(?:ORR )?power/i,
      /reproduce.{1,30}ORR power/i,
    ],
  ],
  [other]: [
    [
      'Randomization strata',
      /(?:randomization and enrollment|patient enrollment) will be stratified by (?:geographic )?region/i,
      /randomi[sz]ation/i,
      /randomi[sz]ation stratification|region.{0,55}ECOG/i,
    ],
    [
      'Safety population eligibility',
      /(?:Safety analysis set includes|ASaT population consists of).{1,94}at least one dose/i,
      /safety|ASaT/i,
      /(?:treated|dosed|dose).{0,55}(?:ASaT|safety)|(?:ASaT|safety).{0,55}(?:treated|dose)/i,
    ],
    [
      'Treatment assignment after a dosing error',
      /incorrect study medication for one cycle.{1,174}treatment group/i,
      /incorrect|mistakenly|dosing error/i,
      /(?:dosing.error|incorrect.{1,35}cycle)/i,
    ],
    [
      'Reporting events in an incorrectly dosed cycle',
      /narrative will be provided.{0,110}incorrectly dosed/i,
      /incorrect|dosing error/i,
      /narrative.{0,75}(?:event|cycle)/i,
    ],
    [
      'Extension cohort and global efficacy population',
      /(?:subjects|patients) randomized in the extension study.{1,85}primary efficacy analysis population/i,
      /extension (?:study|cohort)/i,
      /extension|excluded/i,
    ],
    [
      'TEAE definition and standard follow-up window',
      /treatment.emergent adverse event \(TEAE\) is defined.{1,180}days/i,
      /TEAE|treatment.emergent/i,
      /(?:TEAE|post.last.dose|onset|worsening)/i,
    ],
    [
      'Extended safety window for immune-related or serious events',
      /TEAEs also include.{0,100}days after the last dose/i,
      /immune.related|irAE/i,
      /(?:immune.related|irAE).{0,30}days|days?.{0,40}(?:immune.related|irAE)/i,
    ],
    [
      'Counting recurrent adverse events by maximum grade',
      /counted only once by the highest severity grade/i,
      /highest grade|recurrent|count.{0,30}event/i,
      /highest|once/i,
    ],
    [
      'Independent safety monitoring schedule',
      /regular safety monitoring \(at least every .{1,25}\)/i,
      /monitoring|IDMC/i,
      /month|frequency|schedule/i,
    ],
  ],
}
