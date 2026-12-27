# Aegisora Community Join Automation

## What it does

- Runs once daily at 08:17 UTC, scanning open community join requests.
- Processes only the dedicated issue form containing the workflow marker and the checked invitation-consent checkbox.
- Resolves the signed-in GitHub account, checks existing organization membership and pending invitations, and adds eligible requesters as `Member` to the `contributors` team.
- Never discovers usernames and sends unsolicited organization invitations.
- Keeps unprocessed requests open if GitHub permissions or rate limits stop a run.

## Required repository secret

Create a fine-grained personal access token owned by an Aegisora organization owner. Give it organization `Members` read/write permission (and access to the `aegisora-ai` organization). Store it as the repository Actions secret:

`AEGISORA_ORG_INVITE_TOKEN`

The default `GITHUB_TOKEN` is used only to read, comment on, and close join-request issues. Do not put the organization token in the repository, workflow YAML, or local source files.

## Capacity

The worker processes at most 500 valid, consented requests per run. GitHub enforces its own rolling 24-hour organization-invitation limit: currently 50 for organizations that are neither more than one month old nor on a paid plan, and 500 if the organization is more than one month old or on a paid plan. GitHub may also apply secondary rate limits. The worker stops on rate/permission errors and leaves remaining requests open.

## Activation

1. Add the `AEGISORA_ORG_INVITE_TOKEN` repository secret.
2. Review and merge the workflow and issue-form changes into the default branch.
3. After merging into main, check Actions -> Aegisora Community Join Invitations after the first scheduled run. This workflow uses daily scheduling and does not expose manual dispatch.

Invitations are created only after the user submits the form and explicitly checks the consent box. The invitee must accept the GitHub invitation; it is not an automatic membership transfer.