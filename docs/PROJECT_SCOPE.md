# Project scope

IllamHelp is a pre-production household-services marketplace for India. A member can hire for a job, find work, or do both. Members use desktop and mobile web, Android and iPhone. Admin and support staff use the web console to review verification documents, moderate media and inspect audit events.

## Member journeys

| Journey | Current scope |
| --- | --- |
| Join | Register with a password. Sign in with a username or email and password. Hosted member sign-in supports optional Google and Facebook on configured web and Android deployments. iPhone currently uses password sign-in. Provider verification on hosted staging and store submission checks remain open. [Identity and recovery](IDENTITY.md) |
| Hire | Post a job, choose its visibility, review applicants, assign one worker and track the booking through completion, payment acknowledgements and closing. The parties record payment status. A payment processor and payouts are outside the current flow. |
| Find work | Browse eligible open jobs in Discover. Open a job, apply and follow it in personal lists. Newest is available. Recommended depends on deployment configuration and still needs independent relevance grading. |
| Find a person | Look up a member by public identifier, discover workers by service and area, or respond to incoming invitations. A connection and a field-specific grant are required to see another member’s private contact details. |
| Build trust | Manage a profile, submit private documents for verification, and upload service-related photos and videos. Approval preserves the audience of the job or profile. Profiles show “No rating yet”. No published review source exists. [Member review submission](brd/marketplace.md#reviews-and-reputation) remains outside the implemented flow. |
| Manage an account | Read alerts, manage privacy and settings, stop sharing contact details, and request deletion after resolving active bookings. |

## Targets and boundaries

Initial product targets include 99.9% API availability, p95 core API latency below 300 ms, p95 search latency below 500 ms, mobile cold start below three seconds on a mid-range device, and p95 standard moderation time below 30 minutes. Availability, device timing and moderation turnaround require operational evidence. The scaling guide tracks latency budgets, capacity, recovery and release qualification. See the [release register](brd/acceptance.md#release-register) for open decisions and enforcement gaps, including trade-specific verification requirements and the audience for job media after a block.

The broader product vision includes quote negotiation, chat, dispute resolution, editorial content and optional payment processing. Dynamic pricing, voice assistance, insurance and multi-country support remain outside the current India release.

[Architecture](ARCHITECTURE.md) · [Scale targets and acceptance gates](SCALING.md) · [Open qualification work](SCALING.md#open-qualification-work)
