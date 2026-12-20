# Staff mail request visibility and recovery — 2026-12-20

- Scoped read-only RPC projects only user ID and last signup/invitation request timestamp using the existing staff-email-status scope. It does not prove delivery; verified and approval remain separate.
- Request outcomes during the current staff view are clearly labeled; rate-limit response stops further attempts in that view. Refetch/reopen after the restriction ends. Failure history is not yet persistent.
- CSV includes request status; no new access grants beyond the existing status visibility.
- Recovery links show password setup instead of the ordinary admin view; successful change or cancellation ends the local recovery session, returning to login. Existing passwords and roles are untouched by deployment.
- No bulk mail or external SMTP change. Actual delivery, invite/SMTP provider setup, persistent request audit, and email templates remain separate follow-up work.
