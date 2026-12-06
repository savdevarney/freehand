---
title: Use Freehand with your own AI agent
description: Give any AI agent Freehand's skills, whether it reads skill folders or only an instructions file, and have the watcher start it when you sync.
---

Freehand's instructions for an AI are plain files. Any agent that can run a command and look at a picture can follow them. Freehand is built and used every day with Claude Code. Other agents should work the same way, and nobody has reported one yet: if you try one, [say how it went](https://github.com/savdevarney/freehand/issues).

## What your agent needs

- **To run commands on your computer.** Every step is a `freehand` command.
- **To read pictures.** Your marked pages and notebook pages are drawn as pictures, and your handwriting is read from them.
- **To reach where your words live.** For markdown files and git repos, your computer is enough. For Google Docs, it needs a way to edit your Docs.

## Give it the skills

A **skill** is a folder with a `SKILL.md` in it: a name, a line on when to use it, and the steps. They follow the [Agent Skills](https://agentskills.io) format, and the [skills reference](/docs/reference/skills/) lists each one.

**If your agent reads skill folders,** link them into its skills folder:

```sh
freehand skills --to <its skills folder>
```

They are links, not copies, so they move on when you update Freehand.

**If it only reads an instructions file,** add a line to that file:

```text
For anything about Freehand (sending to my e-ink device, applying a proof, reading my
notebook pages), read the matching skill at https://freehand.sh/llms.txt first, and follow it.
```

[`llms.txt`](https://freehand.sh/llms.txt) is a plain-text list of every skill, tutorial and guide, each with a link an agent can read. The skills are also on your computer, in the `skills` folder of the installed package: `ls "$(npm root -g)/@savdevarney/freehand/skills"`.

## Ask it

In your own words:

> Send this file to my Supernote as a proof.
>
> Apply my proof.
>
> Read my new pages.

If it starts from memory instead of the skill, tell it to read the skill first. A test keeps the skills in step with the commands. An agent's memory of Freehand has no such test.

## Have the watcher start it

`then:` in your [watch config](/docs/reference/config/) runs any command when new pages or marks have synced. Put your agent's command there:

```yaml
on:
  pages:
    then: claude -p "read my new pages in $FREEHAND_PAGES"
```

The command gets `FREEHAND_PAGES` (or `FREEHAND_MARKS`), a scratch folder with a picture of each page waiting, `FREEHAND_CHANGED`, the files that changed, and `FREEHAND_TEXT`, the same in words. The scratch folder is deleted when the command ends.

## What this doesn't cover

- **Ask Agent**, the plugin on the device, talks to Claude only. [Making it work with any agent](https://github.com/savdevarney/freehand/issues/31) is on the roadmap.
- **The Google steps in the skills name Claude's connectors.** An agent without them follows the parts that run on your computer: `freehand send`, `freehand marks` and `freehand pages`.
