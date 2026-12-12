export function matchingCampaign(rules, context) {
  return rules.find((rule) => {
    const path = rule.path.replace(/\/$/, "");
    return (
      rule.enabled &&
      (!path || context.path === path || context.path.startsWith(path + "/")) &&
      (!rule.source || rule.source === context.source) &&
      (!rule.utm || rule.utm === context.utm) &&
      (rule.availability === "any" ||
        context.online === (rule.availability === "online")) &&
      context.seconds >= rule.delay &&
      (rule.trigger !== "scroll" || context.scroll >= rule.depth) &&
      (rule.trigger !== "event" || context.events.includes(rule.event))
    );
  });
}
