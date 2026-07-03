# Navigation

## Organizing Principle

Task-first. The main workflow is more important than internal implementation categories.

## Global Navigation

- Generator: primary workspace for project intake and blueprint review.
- Projects: saved generated projects and recent activity.
- Templates: reusable stack and feature presets.
- Settings: team, permissions, and defaults.

## Page Rules

- Generator pages should keep inputs on the left and generated output on the right on desktop.
- On mobile, input appears before output, with sticky actions at the bottom.
- Detail pages should lead with the project name, stack, status, and next best action.
- Admin-only functions belong in Settings unless they directly affect template authoring.

## Blueprint Studio P1/P2

- P1 Generator: the main generator route keeps the workflow ribbon, left intake form, and right output area, but the output area is now a Blueprint Studio. It must show a generated project summary, module/file/variable/quality metrics, a blueprint outline, module structure, file plan, route access map, quality checks, and delivery actions in one inspectable workspace.
- P2 Projects: the project route starts with saved project records, then opens the selected blueprint in the same page as a detail workspace. The selected blueprint detail should make project status, module structure, implementation queue, file plan, quality gates, preview, and export actions visible without forcing users back to the generator.
- Both stages preserve task-first navigation: Generator is for creating and validating a blueprint; Projects is for returning to saved output, opening its blueprint, and continuing preview/export work.

## Labeling Rules

- Use nouns for destinations and verbs for actions.
- Prefer "Generate" over "Create" when the system produces output from requirements.
- Prefer "Blueprint" for generated plans before code has been exported.
