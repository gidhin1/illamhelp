# Contact sharing and privacy

This policy covers both directions of member sharing, including people who hire and offer work. The [contact requirements](brd/marketplace.md#private-contact-decisions) distinguish implemented actions from open enforcement and interface work.

## What members can see

| Data class | Rule |
| --- | --- |
| Public profile fields | Share only the permitted display identity, services, unrated status and city or area labels within the authorized audience. Resolve name and free-text location exposure under DEC-004. |
| Masked contact details | A permitted profile may show masked primary phone or email. A mask grants no right to the full value. |
| Owner-controlled fields | Phone, alternate phone, email and full address require individual authorization for another member. |
| Never shared with other members | Government IDs, verification documents and internal moderation or risk notes stay outside contact sharing. |

## Two-step approval

1. One member sends a connection invitation. The other accepts. An accepted connection allows the parties to request access.
2. The requester selects fields and states a purpose. Only the owner can approve a nonempty subset of those fields. The decision binds the specific owner, recipient, connection and purpose. Include the booking or dispute context where applicable. Enforce an expiry when required.

Only one active grant is allowed per direction on a connection. A grant without an expiry continues until revoked or invalidated. A new purpose requires a new request and approval. Editing a profile cannot expand the approved fields, extend the expiry or change the purpose.

Only the owner can decline a pending request. Only the requester can withdraw it. Both members see the decision and time in their history. Approval locks the connection and checks its participants, accepted status, pending request and expiry before granting access. A block that wins the lock prevents approval. Blocking closes pending requests without notifying the other person, displays a neutral “Closed” status and revokes active grants in both directions. Repeated delivery with the same action key creates no additional decision or notice.

During approval, show the original request purpose read-only. Compare the submitted purpose after trimming its edges and save the original value. A mismatch leaves the request pending without a grant or notice. Start a new request to change its purpose.

## Job address

A profile address grant and a job address grant are independent. Ordinary job reads, results and booking replies show another member only the catalogue label, or no place when a label is absent or ambiguous. Keyword and radius matching use the public label and its approximate centre. Only the owner receives the private posting fields and coordinates in a job record.

For an accepted or started booking, the owner can share the exact text with the assigned worker after checking the recipient and address. The worker must open the address separately. Each read checks the current assignment, block status and verification. Do not include the address in alerts, receipts, logs or audit metadata. Revoke on request, block, badge withdrawal, assignment or address change, cancellation or completion. A retry cannot restore an earlier grant. A grant cannot retract information the worker already saw.

## Editing a shared contact

Permission follows the field. Replacing a phone number, contact email or full address preserves existing grants. Clearing a field removes its value and any corresponding mask. If the owner adds a value again while a grant is active, the recipient can see it on the next authorized read. Editing the contact email leaves sign-in and recovery unchanged.

Before saving, the owner reviews the public member IDs of everyone with an active grant for a changed field and the affected fields for each person. Show up to 50 recipients per page. Exclude pending requests, inactive grants and blocked connections. Send only field names to check sharing. Keep replacement values in the draft until confirmation. Confirm contact removals even when nobody has access.

Only the final page supplies the signed confirmation for a shared edit. It covers the owner, current edit token and changed contact fields. The ten-minute review window starts on the first page. Restart an expired review. Reload after a conflicting edit, changed permissions or an uncertain save. To exclude a recipient, leave the review, stop sharing in Privacy and check the recipients again before saving.

## Revocation model

The owner can stop sharing the entire grant at any time without the recipient's approval. A block withdraws active permissions in both directions. On the next read the API must check the relationship, grant, field, expiry and policy decision. Withhold the value on any failure. A permission check returns a boolean. Never rely on UI masking alone.

Clear another member’s private details when leaving the view, hiding the app or changing accounts. Discard late responses. Recheck access before redisplaying private details. A revocation cannot recall information someone already copied.

Contact permission and media access have different rules. Stopping contact sharing leaves an accepted connection in place. See the [download policy](MEDIA_MODERATION_POLICY.md#download-policy) for blocks, assigned jobs and existing signed links, and [local checks](SCALING.md#p12-identity-and-revocation-verification) for observed coverage.

## Audit and abuse controls

Record immutable events for connection requests, acceptance, decline and blocking, plus field requests, approval, refusal, reads and revocation. Record actor, target, fields, purpose, time, decision and the relevant request or grant reference. Keep raw contact values out of these records. CON-010 and CON-011 cover outstanding audit and abuse controls.

Require scoped lookup limits, alerts for abnormal access and suspension controls for repeated abuse. Prohibit bulk export except for explicitly authorized legal or compliance work. Staff audit access gives no general right to read private contact values.

## Break-glass exception

Any exceptional access must be limited to a legal obligation, fraud investigation or safety emergency. Require two authorizers, an incident ticket and a subsequent review of every action. This is a policy requirement. Ordinary staff have no supported override workflow.
