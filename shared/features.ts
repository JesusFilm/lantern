/**
 * Features that ship hidden behind a flag. Add a name together with the code it
 * guards, and remove both once the feature has been released to everyone.
 * See docs/development/feature-flags.md.
 *
 * coach is a standing switch: it stays registered so the goal coach, which
 * calls paid external models, can be turned off or limited to a preview.
 */
export const featureNames: readonly string[] = ["focus-draft-defaults", "objective-ideas", "smart-goal-target-date", "weekly-goal-guidance", "slack-updates", "coach", "coach-redesign", "sidebar-collapse", "focus-progress", "weekly-focus-links", "weekly-goal-privacy", "review-activity", "team-api", "team-availability", "weekly-publishing", "owner-api", "member-focus-mcp", "member-draft-mcp", "member-send-mcp", "lead-read-mcp", "review-discussion-mcp"];
