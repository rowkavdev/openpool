# OpenPool

Find open-source issues for spare coding-agent capacity. Maintainers opt in with a file. Contributors choose which projects to trust and how much of their own budget to offer.

**Early development.** The directory is designed to run locally. There is no public hosted registry, usage marketplace or account sign-up.

## Add a project

Commit [.github/openpool.json](.github/openpool.json) on the default branch of a public repository.

~~~json
{"openpool":1}
~~~

This lists issues labelled `good first issue` or `help wanted` as candidates after verification. To narrow the list, specify the exact labels you use.

~~~json
{"openpool":1,"labels":["docs help","agent candidate"]}
~~~

To withdraw, remove the file or set `enabled` to `false`. A directory must observe that change or expire its snapshot. Downloaded images cannot update themselves.

## A card for your README

![Sample project with six candidate issues and two claims](docs/media/project.svg)

This is a fictional example. Missing information stays unknown. A candidate is an invitation to review an issue, never permission to run a script, use an account or submit changes.

## What stays local

Your approvals, usage counts and budget belong on your machine. Never put access tokens, account information, transcripts or commands in a public project file.
