---
title: Teams and access
description: Roles, groups, agent identities and grants, and what Shoko does not copy from your sources.
---

# Teams and access

## The model

- An **organization** holds everything: members, agents, groups, libraries.
- A **library** is one connected source.
- A **group** holds people and agent identities.
- A **grant** gives a group read access to a library.

Access is per library and read-only. There is nothing finer than a library, and nothing that writes.

## Who can read what

| Who               | Reads                                                         |
| ----------------- | ------------------------------------------------------------- |
| Owners and admins | Every library in the organization, and can manage everything. |
| Members           | Only libraries granted to a group they belong to.             |
| Agent identities  | Only libraries granted to a group they belong to.             |

## Roles

Organizations have owners, admins and members. Owners and admins manage libraries, groups, agents, members and billing. Members use what they are granted. Invite people from **Members**.

## Agent identities

An agent identity is a name for an unattended agent, such as `support-bot`. It belongs to the organization, not to a person, so it keeps working when someone leaves.

Create one under **Agents**, add it to a group, and create an API key for it. The key starts with `shk_`, is shown once, and acts as that agent identity. Revoke it from the same page.

## Interactive clients

When someone connects Claude, Cursor or another client with OAuth, the client acts as that person. It can read exactly the libraries that person can read, and it can be disconnected from the client's side or by removing the person.

## What Shoko does not do

**Shoko does not copy per-page permissions from your source.** If a Confluence page is restricted, a private Notion page is shared with the integration, or a Jira project is limited in Jira, those rules do not carry over. Anyone granted the library can search and read everything Shoko indexed from it.

Practical rules:

- Put in a library only what everyone granted it may read.
- Use separate libraries for content with different audiences, and grant each to the right group.
- Create the source token from an account that can read only what you intend to share.

Denials never reveal that a library exists: a library you cannot read looks the same as one that does not exist.
