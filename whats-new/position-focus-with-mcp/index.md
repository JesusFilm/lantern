---
id: position-focus-with-mcp
title: Work on your Position Focus with MCP
date: 2026-12-21
type: feature
summary: Ask Codex for one tip from the Lantern Guide, then use it to draft a goal and get feedback from your career lead.
action:
  label: Open my position focuses
  url: /?page=focuses
---

### Try Lantern in Codex

MCP connects Codex to [Lantern](/). Your first check reads your own work and the Guide without saving or sending anything. **Already connected?** Skip to step 3.

**1. Check your access.** Sign in to Lantern with your work account through JFP One. Already have MCP access? Go to step 2. Your career lead can enrol you in a department and tell you who the Lantern owner is. Send the owner your sign-in email with this request and wait for confirmation.

“Please enable MCP for my Lantern account so I can read my position focuses and the Guide, edit drafts, request review and discuss feedback.”

**2. Connect once.** For Codex CLI, add the block below to **~/.codex/config.toml**. Keep only the permissions the owner granted. Updating an existing entry? Run **codex mcp logout lantern-production-member** in Terminal first, then edit that entry in place.

[mcp_servers.lantern-production-member]\
url = "https://ds-lantern.jesusfilm.org/mcp"\
scopes = ["lantern:focus:read", "lantern:guide:read", "lantern:focus:write", "lantern:review:request", "lantern:review:discuss"]

In Terminal, run **codex mcp login lantern-production-member --oauth-client-registration dcr**. Use the same JFP One account. Check for **Production Lantern** and the permissions you requested. Stop if you see administration access.

**3. Test in a fresh Codex chat.** Type **/mcp**. With all five permissions, expect **nine tools** on the member connection. The check below needs just the two read permissions. Paste this prompt.

“Use only lantern-production-member. Call focuses.list and guide.get. Show my focus titles and dates, then give me one tip from the Guide for writing a SMART goal. If my list is empty, say so. Report any failed call. Make no changes.”

**What success looks like** — Compare the list with [your position focuses](/?page=focuses). An empty list is fine if you haven’t started one. You should still get a tip from the [Guide](/?page=guide).

**Missing a tool?** Run the logout and login commands from step 2, then try a fresh chat. If you see **invalid_scope**, ask the owner to check your permissions. An older connection may need a new name in the settings, login and prompt. Share the tool name or error only. Keep credentials and focus content private.

### Pick a draft and use the Guide

In this fictional example, Sam Patel wants to make video search faster on slow connections. Try Sam’s prompts with your own title and dates.

**Sam** “Use only lantern-production-member. List my position focuses with their dates and versions. Wait for me to choose one.”

**Sam** “Open my 2027 focus for January to June. Use the [Guide](/?page=guide) and our department’s priorities to suggest a SMART goal for my video search objective. Show me before saving.”

![Sam’s Contribution objective connects faster video search on slow connections to the initiative Love What We Build.](objective.webp)

**Sam** “Save this goal under that Contribution objective. By 31 March 2027, halve the search response size on mobile. Show me the whole saved draft and its version. Don’t send it.”

### Send the version you checked

Saving never requests review. Your unsent changes stay private in MCP. In the Lantern web app, your career lead can see saved drafts.

Lantern sends the whole saved version to your department’s current career lead. MCP doesn’t name the recipient. If you’re unsure, check with your department first. Sam confirms that Morgan Lee is the lead and checks the draft, including dates and any development goals.

**Sam** “Request review of this exact saved version now. Include ‘First draft — keen to hear your thoughts.’ If the version changed, stop and ask me again.”

### Read the submission and leave a note

**For career leads only.** Morgan uses a separate connection to review submissions. Ask the owner for review access. Add this separate block alongside your member settings. Follow step 2 using **lantern-production-review** in the commands. Start a fresh chat for reviews.

[mcp_servers.lantern-production-review]\
url = "https://ds-lantern.jesusfilm.org/mcp"\
scopes = ["lantern:lead:read", "lantern:review:discuss"]

**Morgan** “Use only lantern-production-review. Find Sam Patel in my department. Stop if the name is ambiguous. List the submitted versions of Sam’s 2027 focus and wait for my choice.”

**Morgan** “Open the first submission and read its goals and notes. Don’t post anything yet.”

If Sam sends a newer version before Morgan posts, Morgan needs to read it and choose again.

**Morgan** “On that version, post ‘Could the goal say how you will measure the mobile improvement?’”

### Reply, revise and send again

Morgan’s note leaves the goal unchanged. Back in the personal chat, Sam replies on the same submission.

**Sam** “Show me the notes on my first submission.” Then, after reading them, “Reply there with ‘I’ll use the median from our weekly performance report.’”

**Sam** “Update my draft to halve the median mobile search response size by 31 March, measured in the weekly performance report. Add a second goal to keep search under two seconds on simulated 3G by 30 June. Save and show me the new version. Don’t send it.”

Morgan can see that unsent changes exist through MCP, but can’t read them. Sam checks the revised draft and recipient before asking again.

**Sam** “Request review of this exact new version now. Include ‘Updated the goals with measures.’ Stop if anything changed.”

![The new submission specifies the median and weekly report, then adds a two-second target for simulated 3G.](changes.webp)

Morgan can now read the revised goals. The original conversation stays with the first submission. In **Review & discussion**, Sam can still find Morgan’s question beside **Earlier draft**.

![Morgan’s question about measuring the mobile improvement is still attached to the earlier draft.](feedback.webp)
