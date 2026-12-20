---
id: position-focus-with-mcp
title: Work on your Position Focus with MCP
date: 2026-12-21
type: feature
summary: Draft a goal in your AI assistant and keep your career lead’s feedback with the version you sent.
action:
  label: Open my position focuses
  url: /?page=focuses
---

### Connect your own account

MCP lets an assistant like Codex work with Lantern. Sign in to [Lantern](/) with your own JFP One account. Your career lead can enrol you in the department. Ask the **Lantern owner** to grant your account the permissions you need.

**For your own work in Codex CLI**, ask to read your focuses and the Guide, edit drafts, request review and discuss submissions. Keep only the scopes you’ve been granted.

If you already use this entry, run **codex mcp logout lantern-production-member** in Terminal before updating it. Add or update this entry in **~/.codex/config.toml**.

[mcp_servers.lantern-production-member]\
url = "https://ds-lantern.jesusfilm.org/mcp"\
scopes = ["lantern:focus:read", "lantern:guide:read", "lantern:focus:write", "lantern:review:request", "lantern:review:discuss"]

**Reviewing someone else’s work?** As their current career lead, ask the owner for separate review access. Use this entry for submissions and the personal one for your own drafts. Substitute **lantern-production-review** in the logout and login commands.

[mcp_servers.lantern-production-review]\
url = "https://ds-lantern.jesusfilm.org/mcp"\
scopes = ["lantern:lead:read", "lantern:review:discuss"]

**Sign in to MCP** from Terminal with **codex mcp login lantern-production-member --oauth-client-registration dcr**. Sign in again through JFP One. Check your account, **Production Lantern** and the requested permissions. Stop if you see administration access. Approve only the expected permissions. Start a fresh Codex chat and type **/mcp** to check your tools. If one is missing, check both the owner’s grant and your login scopes.

### Pick a draft and use the Guide

In this fictional example, Sam Patel wants to make video search faster on slow connections. Try Sam’s prompts with your own title and dates.

**Sam** “Use only lantern-production-member. List my position focuses with their dates and versions. Wait for me to choose one.”

**Sam** “Open Sam’s 2027 focus for January to June. Use the [Guide](/?page=guide) and our department’s priorities to suggest a SMART goal for my video search objective. Show me before saving.”

![Sam’s Contribution objective connects faster video search on slow connections to the initiative Love What We Build.](objective.webp)

**Sam** “Save this goal under that Contribution objective. By 31 March 2027, halve the search response size on mobile. Show me the whole saved draft and its version. Don’t send it.”

### Send the version you checked

Saving never requests review. Your unsent changes stay private in MCP. In the Lantern web app, your career lead can see saved drafts.

Lantern sends the whole saved version to your department’s current career lead. MCP doesn’t name the recipient. If you’re unsure, check with your department first. Sam confirms that Morgan Lee is the lead and checks the draft, including dates and any development goals.

**Sam** “Request review of this exact saved version now. Include ‘First draft — keen to hear your thoughts.’ If the version changed, stop and ask me again.”

### Read the submission and leave a note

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
