export const frames = {
  author: [
    {
      image: 'author-01.jpg',
      w: 1280,
      h: 850,
      box: [1131, 106, 109, 40],
      target: 'Add trial',
      description:
        'Open Trial library, then choose Add trial. In the form select First time? See the DAPA-HF example and Use example values.',
    },
    {
      image: 'author-02.jpg',
      w: 1280,
      h: 850,
      box: [958, 629, 98, 37],
      target: 'Import PDF',
      description:
        'Verify DAPA-HF, Phase III and the DOI. Choose Import PDF beside SAP v3.0. Wait until Studio detects 52 pages.',
    },
    {
      image: 'author-03.jpg',
      w: 1280,
      h: 850,
      box: [990, 756, 85, 40],
      target: 'Add trial',
      description:
        'Keep the original PDF in this browser if desired. Leave Plan questions with Agent unchecked for the manual route, then add the trial. Scroll down to the DAPA-HF walkthrough.',
    },
    {
      image: 'author-04.jpg',
      w: 1280,
      h: 850,
      box: [899, 599, 127, 18],
      target: 'Link both sections',
      description:
        'Link sections 2.1.1 and 2.1.2. The safety rule spans two pages, so two sections produce three excerpts.',
    },
    {
      image: 'author-05.jpg',
      w: 1280,
      h: 850,
      box: [1042, 599, 148, 18],
      target: 'View worked example',
      description:
        'Check the three linked excerpts on pages 17 and 18, then open the local worked example.',
    },
    {
      image: 'author-06.jpg',
      w: 1280,
      h: 850,
      box: [295, 765, 52, 19],
      target: 'Back',
      description:
        'The example uses two fictional patients randomized to dapagliflozin. Four assignments plus an explanation total 14 points. Leave this example unsaved and choose Paste to write a new question.',
    },
    {
      image: 'author-07.jpg',
      w: 1280,
      h: 850,
      box: [884, 771, 196, 40],
      target: 'Structure locally',
      description:
        'Paste a new question for two fictional participants, 003 and 004, both randomized to placebo. Include the answer table and the rule. Structure locally converts each assignment into a criterion without an AI call.',
      paste:
        'Question: Two fictional DAPA-HF participants were randomized to placebo. Patient 003 received only dapagliflozin. Patient 004 received dapagliflozin for a week, then placebo. Which group should each enter for primary efficacy and for safety?\nAnswer:\n| Patient | Treatment history | Efficacy | Safety |\n|---|---|---|---|\n| 003 | Dapagliflozin only | Placebo | Dapagliflozin |\n| 004 | Dapagliflozin then placebo | Placebo | Placebo |\nTitle: Assign groups after a dosing error\nRule: Use randomized treatment for primary efficacy. For safety, use the only treatment received, or randomized treatment if both were received.\nScope: Randomized DAPA-HF participants who received at least one dose and have a known treatment history.',
    },
    {
      image: 'author-08.jpg',
      w: 1280,
      h: 850,
      box: [819, 755, 166, 40],
      target: 'Submit for review',
      description:
        'Check four High criteria, worth 3 points each. Save draft keeps work editable. For review, choose Submit for review and then Confirm submission. A different reviewer must check the evidence before approval.',
    },
  ],
  agent: [
    {
      image: 'agent-01.jpg',
      w: 1152,
      h: 804,
      box: [710, 415, 195, 34],
      target: 'Interim analyses · RATIONALE-302',
      description:
        'In the public project, open Overview > Coverage map > Full map. Choose the + at Interim analyses and RATIONALE-302. The empty cell shows a coverage gap and says nothing about the study design.',
    },
    {
      image: 'agent-02.jpg',
      w: 1152,
      h: 804,
      box: [766, 476, 155, 37],
      target: 'Work with Agent',
      description:
        'Ask Studio to check the study text. Use Read source to inspect the document first or Draft from source to start manually.',
    },
    {
      image: 'agent-03.jpg',
      w: 1152,
      h: 804,
      box: [813, 447, 145, 35],
      target: 'Suggest options',
      description:
        'Compare the explicit absence on SAP page 33 with safety monitoring on page 9. Click page labels to verify excerpts, adjust ticked passages and confirm Explicitly absent. Leave Your directions empty and choose Suggest options for a guided question.',
    },
    {
      image: 'agent-04.jpg',
      w: 1152,
      h: 804,
      box: [787, 588, 134, 35],
      target: 'Send 1 request',
      description:
        'Use Inspect the outgoing content before confirming. For live use configure AI settings and confirm only if the selected text and prompts may be shared. This tutorial uses a simulated reply from Demo agent.',
    },
    {
      image: 'agent-05.jpg',
      w: 1152,
      h: 804,
      box: [813, 579, 127, 35],
      target: 'Add direction',
      description:
        'Select the recommended distinction, or write your own answer. Click Add direction to use the choice for drafting. You can also ask a follow-up in the text box.',
    },
    {
      image: 'agent-06.jpg',
      w: 1152,
      h: 804,
      box: [624, 693, 128, 39],
      target: 'Review plan',
      description:
        'Keep Distinguish two concepts selected. Each additional direction proposes one more question. Choose Record finding only to document the absence without creating a question.',
    },
    {
      image: 'agent-07.jpg',
      w: 1152,
      h: 804,
      box: [50, 416, 190, 39],
      target: 'Prepare local drafts (1)',
      description:
        'Check the planned count, evidence and direction. Prepare local drafts uses editable templates, so apply additional guidance manually. Draft with AI incorporates it in a separate previewed request.',
    },
    {
      image: 'agent-08.jpg',
      w: 1152,
      h: 804,
      box: [189, 680, 82, 19],
      target: 'Reject & retry',
      description:
        'Read the proposed prompt. Review draft lets you edit and save the question and rubric. Here we reject this broad template and give a narrower instruction before trying again.',
    },
    {
      image: 'agent-09.jpg',
      w: 1152,
      h: 804,
      box: [681, 522, 125, 39],
      target: 'Reject proposal',
      description:
        'Specify the change you want. Reject proposal preserves the prior version in Plan history and reopens this direction, without adding a question or submitting it.',
      paste:
        'Use one hypothetical IDMC safety meeting. Ask whether it counts as a planned interim efficacy analysis.',
    },
    {
      image: 'agent-10.jpg',
      w: 1152,
      h: 804,
      box: [50, 712, 130, 39],
      target: 'Draft with AI',
      description:
        'Tick Use my feedback in the next AI draft to include this note. Draft with AI opens a new preview. After a successful generation, use Review draft to check evidence and criteria, then explicitly save or submit for review.',
    },
  ],
  new: [
    {
      image: 'agent-new-study.jpg',
      w: 1152,
      h: 804,
      box: [429, 700, 184, 19],
      target: 'Plan questions with Agent',
      description:
        'For a new trial, open Add trial. Enter DEMO-01 and paste the fictional example text below. Select Plan questions with Agent, then choose Add trial.',
      paste:
        'Synthetic example. No interim analysis is planned. An independent committee will review safety data.',
    },
    {
      image: 'agent-new-scope.jpg',
      w: 1152,
      h: 804,
      box: [563, 692, 188, 39],
      target: 'Check selected topics',
      description:
        'On the new study, click Clear selection, choose only Interim analyses and run the local source check. The study has no existing questions.',
    },
    {
      image: 'agent-new-record.jpg',
      w: 1152,
      h: 804,
      box: [608, 692, 143, 39],
      target: 'Record finding',
      description:
        'The synthetic source explicitly rules out a planned interim analysis. Verify the exact quote and choose Record finding only, then Record finding to preserve the conclusion without drafting a question.',
    },
    {
      image: 'agent-new-result.jpg',
      w: 1152,
      h: 804,
      box: [50, 635, 1052, 41],
      target: 'Finding recorded. No question requested.',
      description:
        'The plan shows zero items, the recorded finding and its evidence. Open Revise choices to revisit this topic later, or return to the coverage map to see the Finding label.',
    },
  ],
  ratings: [
    {
      image: 'ratings-01.jpg',
      w: 1280,
      h: 858,
      box: [295, 565, 918, 73],
      target: 'Report ai-A',
      description:
        'Open Evaluation lab, then Open evaluation for VISIT-01 in the synthetic ratings workspace. Scroll to the scorecards and choose Report ai-A, the example judge score for response A.',
    },
    {
      image: 'ratings-02.jpg',
      w: 1280,
      h: 858,
      box: [312, 623, 138, 15],
      target: 'Review disagreements',
      description:
        'In Human and model ratings, both reviewers scored the same answer set. Three of four criteria agree (75%). Weighted scores are 100% for the human and 87.5% for the judge. Click Review disagreements.',
    },
    {
      image: 'ratings-03.jpg',
      w: 1280,
      h: 858,
      box: [520, 251, 137, 37],
      target: 'Disagreements · 1',
      description:
        'Select Disagreements to isolate the one disputed criterion in this report. The cited fictional protocol counts days 26 through 30 including both endpoints.',
    },
    {
      image: 'ratings-04.jpg',
      w: 1280,
      h: 858,
      box: [296, 572, 917, 98],
      target: 'AI judge / Human reviewer',
      description:
        'The answer accepts day 30 but calls it only the edge. The low-weight check asks for an explanation of inclusion. The judge marked fail and the human marked pass. No human explanation was recorded. Decide whether to require explicit wording before recommending a rubric edit.',
    },
  ],
  evaluation: [
    {
      image: 'loop-01.jpg',
      w: 1280,
      h: 840,
      box: [1019, 106, 221, 40],
      target: 'Open evaluation & exports',
      description:
        'Open Evaluation lab in the left sidebar. Select VISIT-01 in this fictional workshop, then open the evaluation and export tools. Manual practice is excluded from verified model comparisons.',
    },
    {
      image: 'loop-02.jpg',
      w: 1280,
      h: 840,
      box: [936, 555, 278, 40],
      target: 'Build & test task',
      description:
        'Verify that the two approved VISIT-01 decisions are selected, then build the public task. The demo includes no real participants.',
    },
    {
      image: 'loop-03.jpg',
      w: 1280,
      h: 840,
      box: [886, 700, 99, 40],
      target: 'Test rubric',
      description:
        'Inspect the task the answering agent sees. The scoring criteria and reference answers stay private. Open Test rubric to practice with manual verdicts.',
    },
    {
      image: 'loop-04.jpg',
      w: 1280,
      h: 840,
      box: [814, 735, 171, 40],
      target: 'Next unrated question',
      description:
        'P-001 asks if day 30 qualifies. Enter “Yes.” and mark High pass for the decision, Low fail for omitting why day 30 counts. Move to P-002. Enter “Keep day 29. Both are one day from day 28 and ties go to the later day.” and mark both criteria pass. Click Score & save.',
      paste: 'Keep day 29. Both are one day from day 28 and ties go to the later day.',
    },
    {
      image: 'loop-05.jpg',
      w: 1280,
      h: 840,
      box: [295, 400, 690, 40],
      target: 'Review feedback',
      description:
        'The manual scorecard shows 87.5%. P-001 lost its Low criterion while P-002 passed both. Click Review feedback to inspect that specific miss.',
    },
  ],
  feedback: [
    {
      image: 'loop-06.jpg',
      w: 1280,
      h: 840,
      box: [1096, 320, 100, 19],
      target: 'Open source',
      description:
        'The recorded answer says “Yes.” The source includes day 30, but the answer never explains that boundary. Open the highlighted protocol in a separate tab to verify the rule and return to this finding.',
    },
    {
      image: 'loop-07.jpg',
      w: 1280,
      h: 840,
      box: [578, 634, 94, 40],
      target: 'Save note',
      description:
        'Choose Ambiguous scoring criterion to clarify the wording in this example. Write “Require an explicit explanation that the last day counts.” Save note preserves the original rating. If the rubric is already adequate, choose Incomplete or wrong answer instead.',
      paste: 'Require an explicit explanation that the last day counts.',
    },
    {
      image: 'loop-08.jpg',
      w: 1280,
      h: 840,
      box: [682, 634, 129, 40],
      target: 'Revise criterion',
      description:
        'Open Revise criterion to edit the single scoring rule. The note alone has not changed the approved question.',
    },
    {
      image: 'loop-09.jpg',
      w: 1280,
      h: 840,
      box: [593, 383, 605, 74],
      target: 'Use wording',
      description:
        'Type a revision manually, or click Ask AI for a revision. Review the preview before Send 1 request. The illustrated AI suggestion is simulated. Verify the wording against the quote and select Use wording to copy it into the editable field.',
      paste: 'Explains that day 30 qualifies because the visit window includes its last day.',
    },
    {
      image: 'loop-10.jpg',
      w: 1280,
      h: 840,
      box: [578, 633, 126, 40],
      target: 'Create revision',
      description:
        'Check Revised criterion against the protocol. Create revision makes a v2 draft while preserving the original v1 submission and scorecard.',
    },
    {
      image: 'loop-11.jpg',
      w: 1280,
      h: 840,
      box: [1080, 102, 166, 40],
      target: 'Submit for review',
      description:
        'Check the new v2 draft, then click Submit for review and Confirm submission to lock this version for the reviewer.',
    },
  ],
  review: [
    {
      image: 'loop-12.jpg',
      w: 1280,
      h: 840,
      box: [1143, 392, 76, 19],
      target: 'Open review',
      description:
        'In Review queue, expand VISIT-01 and locate the submitted Visit eligibility v2. Open review displays the linked decision and question.',
    },
    {
      image: 'loop-13.jpg',
      w: 1280,
      h: 840,
      box: [1136, 270, 84, 19],
      target: 'Switch profile',
      description:
        'The author cannot approve their submission. In this local simulation, switch to Demo Reviewer, then Save profile. Real review should be done by a different person.',
    },
    {
      image: 'loop-14.jpg',
      w: 1280,
      h: 840,
      box: [290, 541, 509, 20],
      target: 'Q1 · Visit eligibility (2)',
      description:
        'Verify the decision rule and quote against Inspect source. Expand Q1 to check both scoring criteria and the private reference answer.',
    },
    {
      image: 'loop-15.jpg',
      w: 1280,
      h: 840,
      box: [1021, 440, 109, 40],
      target: 'Approve',
      description:
        'The revised C2 should reward an explicit explanation. For a defect, target Q1 · Criterion 2 under Comment on and write a note before Request changes. For this correct version, click Approve, then Confirm approval.',
    },
  ],
  retest: [
    {
      image: 'loop-16.jpg',
      w: 1280,
      h: 840,
      box: [886, 379, 318, 21],
      target: 'Build or export this trial',
      description:
        'After independent approval, return to Build or export this trial for the updated package. Revision 2 changes the rubric only.',
    },
    {
      image: 'loop-17.jpg',
      w: 1280,
      h: 840,
      box: [814, 735, 171, 40],
      target: 'Next unrated question',
      description:
        'Build & test task and open Test rubric again. Enter “Yes. Day 30 is the last included day.” for P-001 v2. Mark both criteria pass. Repeat the same day 29 answer and two passes on P-002. Click Score & save to create another manual scorecard.',
      paste: 'Yes. Day 30 is the last included day.',
    },
    {
      image: 'loop-18.jpg',
      w: 1280,
      h: 840,
      box: [958, 60, 29, 29],
      target: 'Close',
      description:
        'The new manual scorecard is 100.0%. Both the answer and rubric changed. This exercise does not demonstrate model improvement. Close the dialog and open Feedback loop from the sidebar to return to the original Visit eligibility finding.',
    },
    {
      image: 'loop-19.jpg',
      w: 1280,
      h: 840,
      box: [310, 401, 889, 38],
      target: 'Follow-up scorecard',
      description:
        'In Needs review, open the original P-001 issue. Enter a resolution note. Compare retest results appears once a qualifying scorecard exists. Select P-001 v2 from the Follow-up scorecard list.',
    },
    {
      image: 'loop-20.jpg',
      w: 1280,
      h: 840,
      box: [400, 746, 105, 40],
      target: 'Resolve',
      description:
        'Choose the v2 P-001 pass as the Follow-up scorecard. Compare the old fail to the new pass and inspect the answer. Write “The second answer states the inclusive boundary.” and Resolve. The Resolved tab preserves both scorecards.',
      paste: 'The second answer states the inclusive boundary.',
    },
  ],
}
