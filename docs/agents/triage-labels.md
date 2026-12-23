# Triage Labels

The triage skill uses five state roles. For a local ticket, record exactly one selected state as `Triage: <value>` in the ticket's existing metadata block. Leave `Status` to the feature tracker because it records workflow progress.

| Canonical role | Value | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | Maintainer needs to evaluate this issue |
| `needs-info` | `needs-info` | Waiting on the reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified and ready for an agent |
| `ready-for-human` | `ready-for-human` | Requires human implementation |
| `wontfix` | `wontfix` | Will not be actioned |

The triage skill also assigns one category. Record it separately as `Triage type: bug` or `Triage type: enhancement`. Feature-specific `Type` fields, such as Wayfinder's `research`, `prototype`, `grilling`, or `task`, keep their existing meanings.

When a skill refers to a triage state role, use the matching `Triage` value above.
