# Freehand: notes for agents

- What it is and how to set it up: [README.md](README.md). How the pieces fit and what's next: [docs/architecture.md](docs/architecture.md).
- How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md).
- Tasks: [GitHub issues](https://github.com/savdevarney/freehand/issues) are for what a person using Freehand would want to find, vote on or help with. There is no to-do file in the repo.
  - Open one for a feature of real size (a device, an app, an agent, a platform), for a bug someone can hit in a released version that isn't fixed the same day, and for a call for help, such as testers for a device nobody here owns. An issue someone else opened stays an issue.
  - Don't open one for a small fix, a chore, a dependency update or a docs touch-up: open the pull request, which is the record.
  - Don't open one for something small that is left for later, or for a step only the maintainer can take (a check on a device, an account setting, a decision). Say it in your report: the maintainer keeps that list outside the repo.
  - Never open one for a security gap. [SECURITY.md](SECURITY.md) says how those are reported.
- Changing a command: its notes are the comment its script opens with. `freehand <command> --help` and the commands reference print them, so that is where an option is documented. The skills (`skills/*/SKILL.md`) are the how-to guides written for an agent, and `tools/lockstep.test.ts` fails when a skill, a doc or the README names a command or an option that doesn't exist, links to a file or a docs page that isn't there, or (the README's map of the repo) leaves out a folder, a skill or a workflow. Change the notes, the guide, the skill and the README together, then `npm run docs:generate`.
- The local loop comes first: everything a person does on their own computer works with no Apps Script, Google Cloud or GitHub token. The cloud is a step up, never a requirement.
