// Recreate the initial demonstration workspace only. Never modifies SQLite.
import { readFileSync, writeFileSync } from 'node:fs'
import { generateQuestions, seedRules } from '../src/domain.ts'
import type { Content, Decision, Review, Trial, Status } from '../src/types.ts'
const trials: Trial[] = JSON.parse(readFileSync('data/trials.json', 'utf8').replace(/^\uFEFF/, ''))
const projects = [
  {
    id: 'oncology',
    name: 'Oncology design pilot',
    description: 'Phase III clinical trial design and analysis',
    trialIds: ['bgb', 'kn189'],
  },
]
const decisions: Decision[] = [],
  reviews: Review[] = []
function add(
  id: string,
  trialId: string,
  sections: string[],
  category: string,
  title: string,
  rule: string,
  scope: string,
  exceptions: string,
  status: Status,
  day: number,
) {
  const t = trials.find((t) => t.id === trialId)!
  const content: Content = {
    title,
    scope,
    rule,
    exceptions,
    category,
    questions: [],
    evidence: sections.map((sectionId) => ({
      sectionId,
      quote: t.sections.find((r) => r.id === sectionId)!.text.split('\n')[0],
    })),
  }
  content.questions = generateQuestions(content)
  const author = status === 'draft' ? 'Local author' : 'Demo Author'
  const updated = new Date(Date.UTC(2026, 11, day, 13, 12)).toISOString()
  const history = status === 'draft' ? [] : [{ revision: 1, content, author, submitted: updated }]
  decisions.push({
    ...content,
    id,
    trialId,
    projectId: 'oncology',
    status,
    revision: 1,
    author,
    history,
    updated,
  })
  if (status === 'approved' || status === 'changes')
    reviews.push({
      id: 'rev-' + id,
      decisionId: id,
      revision: 1,
      reviewer: 'Demo Reviewer',
      action: status,
      target: 'Decision',
      note:
        status === 'approved'
          ? 'Example approval for local practice. Confirm the source and rubric before research use.'
          : 'Please specify which stratification factors enter the hazard ratio model and cite the analysis section.',
      time: updated,
    })
}
add(
  'new-therapy',
  'bgb',
  ['pfs'],
  'Endpoints',
  'Primary PFS censoring at new therapy',
  seedRules.pfs,
  'Primary PFS analysis with an adequate baseline. New treatment starts before progression or death, with at least one eligible scan and no competing censoring rule.',
  'An adequate stable scan on the start date qualifies. Sensitivity analysis 1 ignores new therapy.',
  'draft',
  17,
)
add(
  'missed',
  'kn189',
  ['kn-pfs'],
  'Endpoints',
  'PFS after missed assessments',
  seedRules.missed,
  'Primary PFS and sensitivity analyses after missed visits, with no competing rule.',
  'Sensitivity analysis 1 censors at the last assessment before the missed visits. Sensitivity analysis 2 counts an event, as in the primary analysis.',
  'review',
  16,
)
add(
  'teae',
  'bgb',
  ['teae', 'followup'],
  'Safety',
  'TEAE reporting after discontinuation',
  seedRules.teae,
  'New study-drug-related serious adverse event after the last dose. The participant is alive and in follow-up.',
  'The immune-mediated exception applies despite new therapy. Recording does not guarantee summary inclusion.',
  'approved',
  15,
)
add(
  'strata',
  'bgb',
  ['methods'],
  'Endpoints',
  'Stratification in the PFS analysis',
  'Use a stratified log-rank test and a stratified Cox model.',
  'Primary analysis of progression-free survival.',
  'Sensitivity analyses use the ITT population only.',
  'changes',
  14,
)
add(
  'safety',
  'kn189',
  ['kn-pop'],
  'Analysis populations',
  'Treatment assignment for safety',
  'Include participants who received at least one dose. Group them by the treatment received, applying the protocol exception.',
  'Safety analyses where actual treatment may differ from randomization.',
  'If exactly one cycle was incorrect and the others were correct, keep the correct group and describe events in the affected cycle separately.',
  'review',
  13,
)
add(
  'interim',
  'kn189',
  ['kn-ia2'],
  'Interim analyses',
  'Second interim analysis timing',
  'Plan the second interim analysis at approximately 468 PFS events. This is the final PFS analysis and an interim OS analysis.',
  'The planned second interim analysis for KEYNOTE-189.',
  'The projected 332 deaths are not an independent trigger.',
  'approved',
  12,
)
writeFileSync('data/seed.json', JSON.stringify({ projects, decisions, reviews }, null, 2) + '\n')
