# Agent Guidance

## Commit attribution

- Attribute every commit solely to the human who requested the work.
- Never use Amp or any other AI/agent identity as a commit author or coauthor, and never add an AI `Co-authored-by` trailer.
- Before committing, if Git's configured identity is missing or belongs to an AI/agent, supply the human requester's identity explicitly. Ask the requester if their identity is not known.

## Checks

- Run `pnpm typecheck`, `pnpm test` and `pnpm build` before committing.
- Restart the server after a client build; it keeps the built files in memory.

## Art

- Every room is a 64 px-per-cell module with a matching `_team.png` mask, and must join seamlessly with its neighbours stacked and side by side.
- Never ship placeholder art; generate it through the pipeline in `art/tools`.
