# Freehand: notes for agents

- What it is and how to set it up: [README.md](README.md). How the pieces fit and what's next: [docs/architecture.md](docs/architecture.md).
- How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md).
- Tasks: [TODO.md](TODO.md). Requests from people using Freehand come in as GitHub issues.
- Changing a command: its notes are the comment its script opens with. `freehand <command> --help` and the commands reference print them, so that is where an option is documented. The skills (`skills/*/SKILL.md`) are the how-to guides written for an agent, and `tools/lockstep.test.ts` fails when a skill or a doc names a command or an option that doesn't exist. Change the notes, the guide and the skill together, then `npm run docs:generate`.
- The local loop comes first: everything a person does on their own computer works with no Apps Script, Google Cloud or GitHub token. The cloud is a step up, never a requirement.
