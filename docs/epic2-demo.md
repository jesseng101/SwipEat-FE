# Epic 2 Sprint review demo

Start the real stack using [the T17 integration guide](epic2-integration.md).
Use Host + 2 Guests in independent browser sessions. Keep another independent Guest
available for Proceed and late-entry cases. Use English nicknames that are easy to identify
on screen. State that the 160 places and allergy/dietary tags are fictional demo data.

## 1. Start and collect personal criteria

1. Host creates a room at **HCMUT Campus 1**. Record the room code and invite link.
2. With only Host + 1 Guest, show Start disabled with the minimum-three explanation.
3. A second Guest joins. Host clicks **Start Context Collection**. All three open Criteria
   without manually reloading. Guests have no Start/Generate control.
4. Submit an empty form to show required radius/budget/cuisine errors. Select **3 km**,
   Save Draft, refresh and show the saved selection. Choose No preference for budget/cuisine;
   leave dietary/allergies empty. Empty optional fields are valid.
5. Submit one participant at a time. Show only Not Started / In Progress / Submitted /
   Reconnecting on Group Status, with no individual criteria values.
6. Use **Edit My Criteria** and change a selection: status returns to In Progress until
   resubmission. A simple open/close of Edit does not revoke the submission.

## 2. Generate one shared deck

1. Set the three radii to **5, 3 and 10 km** and submit all three, with broad preferences.
2. Host generates. Show generating feedback when visible; generation can complete quickly
   on the local seed, so do not claim a fixed animation duration.
3. All three show **20 eligible places**. Open **View eligible places** and compare the first
   few IDs/order using DevTools if necessary. The effective radius is the smallest, **3 km**.
4. Refresh one Guest: the same saved deck returns. Criteria are locked after generation.
5. Show the Demo data notice. Evaluation/swiping is an Epic 3 handoff, outside Epic 2.

## 3. No Match, then manual revision

Use a new room at **KTX Khu B**, with three participants and radius **1 km** for all.
Budget/cuisine are No preference. One participant selects **Vegan** and
**Crustacean Shellfish**; the others leave optional selections empty.

1. Submit all three and Generate. Show No matching places, no partial deck, and the note
   that mandatory constraints were not relaxed. Unchanged retry remains disabled.
2. That participant clicks **Review My Criteria**. Show both selections still present.
3. For this fictional demo case only, the participant manually clears both Vegan and
   Crustacean Shellfish and resubmits. Clearing only the allergy can still leave no vegan
   place inside 1 km. Do not suggest that real users should drop medical requirements.
4. Host retries after valid submissions. All three see the same smaller deck (1–19 places).

## 4. Proceed and late-entry permissions

Use a new room with **Host + 3 Guests**. Start; Guests submit while Host remains pending.

1. Host selects **View Group Status**, then **Proceed with Submitted Participants**.
2. Read the confirmation: pending people, including this Host, wait for the next round.
3. Confirm. The three submitted Guests receive the deck; the excluded Host keeps its
   room role but receives no deck. Being Host does not grant private round/deck access.
4. A new Guest joins using the invite link. They enter the room and wait in Lobby;
   they do not join the active/finalized round. This follows the current contract rather
   than the old task-breakdown wording that rejected late entry entirely.
5. The current Host leaves and transfers Host to that late Guest. The new Host opens
   **View Group Status** on the first click and sees public completion status; the existing
   deck stays private to its included participants.

## 5. Recovery, minimum group and terminal states

1. In a collecting room, open the same participant in two normal tabs. Make unsaved
   changes in A, save different values in B. A retains its edits and offers Use Saved Version.
   Closing B leaves A connected as the same participant.
2. Close all tabs of one submitted Guest, show Reconnecting to others, then reopen the
   invite/room link within **60 seconds** in the same browser profile. Identity and saved
   criteria return. A different private session would represent a different participant.
3. Repeat and remain absent beyond 60 seconds. Show removal and updated group readiness.
   With fewer than three remaining, Generate is blocked; Host can confirm Cancel Round
   and Return to Lobby. Remaining sessions stay in the room.
4. For Room Closed/Expired, use a dedicated QA room or the agreed controlled test setup.
   Show the terminal screen and safe Back to Home action. Do not change timestamps or
   delete data in a shared/staging database just to film a demo.

Record the deployed revision, room code, devices and any defect for each run. Keep session
tokens and authorization headers out of recordings/screenshots. Staging/device QA results
belong in Vy's test report; this script is the presentation sequence.
