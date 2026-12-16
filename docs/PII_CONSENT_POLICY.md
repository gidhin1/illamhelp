# Contact sharing and privacy

This policy covers both directions of member sharing, including people who hire and offer work. The [contact requirements](brd/marketplace.md#private-contact-decisions) distinguish implemented actions from open enforcement and interface work.

## What members can see

| Data class | Rule |
| --- | --- |
| Public profile fields | Share only the permitted display identity, services, rating summary and city or area labels within the authorized audience. Resolve name and free-text location exposure under DEC-004. |
| Masked contact details | A permitted profile may show masked primary phone or email. A mask grants no right to the full value. |
| Owner-controlled fields | Phone, alternate phone, email and full address require individual authorization for another member. |
| Never shared with other members | Government IDs, verification documents and internal moderation or risk notes stay outside contact sharing. |

## Two-step approval

1. One member sends a connection invitation. The other accepts. An accepted connection allows the parties to request access.
2. The requester selects fields and states a purpose. Only the owner can approve a nonempty subset of those fields. The decision binds the specific owner, recipient, connection and purpose. Include the booking or dispute context where applicable. Enforce an expiry when required.

Only one active grant is allowed per direction on a connection. A grant without an expiry continues until revoked or invalidated. Authorization is field-based. A subsequent edit can change the value returned on the next permitted read. The client must explain this behavior.

Only the owner can decline a pending request. Only the requester can withdraw it. Both members see the decision and time in their history. Approval locks the connection and checks its participants, accepted status, pending request and expiry before granting access. A block that wins the lock prevents approval. Blocking closes pending requests without notifying the other person, displays a neutral “Closed” status and revokes active grants in both directions. Repeated delivery with the same action key creates no additional decision or notice.

## Revocation model

The owner can stop sharing the entire grant at any time without the recipient's approval. A block withdraws active permissions in both directions. On the next read the API must check the relationship, grant, field, expiry and policy decision. Withhold the value on any failure. A permission check returns a boolean. Never rely on UI masking alone.

Contact permission and media access have different rules. Stopping contact sharing leaves an accepted connection in place. See the [download policy](MEDIA_MODERATION_POLICY.md#download-policy) for blocks, assigned jobs and existing signed links, and [local checks](SCALING.md#p12-identity-and-revocation-verification) for observed coverage.

## Audit and abuse controls

Record immutable events for connection requests, acceptance, decline and blocking, plus field requests, approval, refusal, reads and revocation. Record actor, target, fields, purpose, time, decision and the relevant request or grant reference. Keep raw contact values out of these records. CON-010 and CON-011 cover outstanding audit and abuse controls.

Require scoped lookup limits, alerts for abnormal access and suspension controls for repeated abuse. Prohibit bulk export except for explicitly authorized legal or compliance work. Staff audit access gives no general right to read private contact values.

## Break-glass exception

Any exceptional access must be limited to a legal obligation, fraud investigation or safety emergency. Require two authorizers, an incident ticket and a subsequent review of every action. This is a policy requirement. Ordinary staff have no supported override workflow.
