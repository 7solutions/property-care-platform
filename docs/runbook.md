# Runbook

Procedures for the people who run the platform (operator, admins). Each one says when to use it, who may carry it out, and the steps. Never run any of this against production without the tenant's written request, and never paste keys or tokens into tickets, chats or this file.

## Admins per tenant

Every tenant keeps **at least two active admins** (decided 2026-12-07, see `docs/open-questions.md`). An admin who loses their authenticator is reset by the other admin on `/users` in the portal (written to `audit_log`). The database itself guarantees only one active admin per tenant (the last admin cannot be demoted or deleted); keeping a second one is the tenant's responsibility, checked when a tenant is set up.

## Break-glass: reset an admin's two-factor login when no other admin can

**When:** an admin has lost their authenticator, and no other admin of the same tenant can reset them in the portal (for example, the second admin has also lost access, or is unreachable for an urgent case).

**Who:** the platform operator, with access to the project's service role key (from the password manager, never from the repository). Two people: one carries out the steps, the other checks them.

**Before you start:**

1. Confirm the person's identity by a channel already on record (phone number in their profile, in person). An email asking for a reset is not enough.
2. Get the approval of another active admin of the same tenant (in writing, e.g. a signed email). That admin is recorded as the actor in the audit log. If the tenant has no other active admin, stop: the audit function refuses, and the tenant must first restore a second admin (see below).
3. Note the target's profile id and the approving admin's profile id (Supabase dashboard, Table Editor, `profiles`).

**Steps** (from a trusted machine, with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` of the right project in the environment, not in a file in the repository):

1. List the target's factors with the Supabase admin API: `auth.admin.mfa.listFactors({ userId: <target profile id> })`.
2. Delete each factor: `auth.admin.mfa.deleteFactor({ id: <factor id>, userId: <target profile id> })`. Note the ids of the factors actually deleted.
3. Record the reset: call `public.log_mfa_reset` with the service role, e.g. `rpc("log_mfa_reset", { p_target_profile_id: <target>, p_actor_id: <approving admin>, p_factor_ids: [<deleted factor ids>] })`. The function checks that the actor is an active admin of the target's tenant and not the target, and writes the reset to `audit_log`.
4. Tell the person to log in: they will be asked to set up a new authenticator. Their existing sessions drop to aal1 at the next token refresh (at most the JWT expiry, 15 minutes).
5. Keep the approval, the identity check and the time of the reset in the operator log.

**Never:** edit the `auth` schema by hand, delete the user, or skip step 3. If step 3 fails after factors were deleted, retry it with the same factor ids; if it keeps failing, record the reset in the operator log and fix the cause before closing the case.

**A tenant with only one admin left:** the operator must not reset that admin alone, because `log_mfa_reset` will not accept the target as their own actor. The tenant first names a second admin (created by the operator through the admin API and `profiles`, with the tenant's written request); that admin logs in, sets up their own authenticator, and resets the first one in the portal.
