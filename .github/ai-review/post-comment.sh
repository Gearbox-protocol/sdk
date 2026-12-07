#!/usr/bin/env bash
# Renders the AI review (JSON matching schema.json) and posts it as one sticky
# comment per PR, edited on every push.
#
# Env: REVIEW, PR_NUMBER, HEAD_SHA, GH_TOKEN, GITHUB_REPOSITORY.
set -euo pipefail

# jq exits 0 on empty input, so a missing review must be rejected explicitly.
jq -e '.findings | type == "array"' <<<"$REVIEW" > /dev/null

if [ "$(jq '.findings | length' <<<"$REVIEW")" -eq 0 ]; then
  review_md="No findings."
else
  review_md="$(jq -r '
    def rank: {"High": 0, "Medium": 1, "Low": 2}[.severity];
    .findings
    | sort_by(rank)
    | map(
        "### [\(.severity)] \(.title)\n\n"
        + "- **Location:** `\(.location)`\n"
        + "- **Description:** \(.description)"
      )
    | join("\n\n")
  ' <<<"$REVIEW")"
  review_md+=$'\n\n'"These findings need a reviewer's approval on the \`ai-review-ack\` job of this run."
fi

marker='<!-- ai-review -->'
body="$(printf '%s\n## AI review\n\nReviewed %s.\n\n%s\n' "$marker" "$HEAD_SHA" "$review_md")"
comments="repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments"
id="$(gh api --paginate "$comments" \
  --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .id" \
  | tail -n 1)"
if [ -n "$id" ]; then
  gh api --method PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id" -f body="$body" > /dev/null
else
  gh api --method POST "$comments" -f body="$body" > /dev/null
fi
