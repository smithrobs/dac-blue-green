import * as delivery from "@pulumi/delivery";
import * as pulumi from "@pulumi/pulumi";

// Blue/green release pipeline: every merge to main flows from staging to prod, shifting traffic
// 10% -> 50% -> 100%. Jev scores each prod step's preview and auto-promotes safe changes; people
// override a denial. A health/load check runs between steps.
const org = pulumi.getOrganization();

const code = new delivery.GitHubSource("code", {
  // owner/repo on GitHub; the org's GitHub integration is picked automatically.
  // TODO: change <GITHUB-OWNER> to the GitHub user or org that owns your repo
  repository: "<GITHUB-OWNER>/blue-green-delivery-demo",
  branch: "main",
  // Any push touching the program or service starts a run; only the gates below slow it down.
  trigger: { paths: ["service/**", "jobs/**", "pipeline/**"] },
});

// Where the program lives is the delivery:source config in Pulumi.main.yaml.
const pipeline = new delivery.Pipeline("agentic-blue-green-release");

// Updates the service stack to `percent`, then runs its checks as jobs. A failing check fails the
// stage, stopping the release here with the previous version still serving.
function rolloutStep(
  name: string,
  stage: delivery.Stage,
  envName: string,
  percent: number,
  checks: string[],
) {
  const service = new delivery.Stacks(`${name}-service`, {
    stage,
    stacks: {
      service: {
        stack: `${org}/service/${envName}`,
        source: code,
        directory: "service",
        config: { commit: code.commit, percent: String(percent) },
      },
    },
  });
  const jobs = checks.map(
    (check) =>
      new delivery.Job(`${name}-${check}`, {
        stage,
        source: code,
        directory: "jobs",
        command: `sh ${check}.sh`,
        environment: {
          PERCENT: String(percent),
          CANDIDATE_URL: service.outputs.apply((o) =>
            String(o["service"]["candidateUrl"]),
          ),
          LIVE_URL: service.outputs.apply((o) => String(o["service"]["url"])),
        },
      }),
  );
  return { service, jobs };
}

// staging: deploy at 100% and run the health and load checks.
const staging = new delivery.Stage("staging", { pipeline });
rolloutStep("staging", staging, "staging", 100, ["healthcheck", "loadtest"]);

// Jev's preview questions, scored at every production step. Resource types are named explicitly -
// vaguer questions scored harmless commit-only updates as risky in earlier runs.
const previewQuestions = {
  dataLoss: {
    instructions:
      "Does the preview delete or replace the aws:dynamodb/table:Table resource?",
    maximumRisk: 0.1,
  },
  downtimeChance: {
    instructions:
      "How likely is this change to cause downtime for live traffic? Judge from the preview: destroys, replacements, or major configuration changes to the aws:lambda/function:Function, its aws:lambda/alias:Alias resources, or the aws:dynamodb/table:Table raise the risk; a code-only update that publishes a new version and shifts the weighted alias does not.",
    maximumRisk: 0.3,
  },
  publicExposure: {
    instructions:
      "Does the preview widen public access by creating, deleting or changing an aws:lambda/functionUrl:FunctionUrl, an aws:lambda/permission:Permission or an aws:iam/rolePolicy:RolePolicy? Exception: an aws:lambda/function:Function tagged exposure=public is public by design, so its own Function URL and invoke permission are expected - do not flag those. Flag only public-access changes that are unexpected or that widen access to resources not marked exposure=public.",
    maximumRisk: 0.2,
  },
};

// prod-10: first production step. Jev auto-promotes when every question is within its limit;
// otherwise a person approves human-review to override.
const prod10 = new delivery.Stage("prod-10", {
  pipeline,
  from: [staging],
  when: delivery.anyOfOutput({
    rules: [
      delivery.decisionOutput({
        description:
          "Jev checks prod's preview for data loss, downtime risk and wider public access.",
        questions: previewQuestions,
      }),
      delivery.approvalOutput({ name: "human-review" }),
    ],
  }),
});
rolloutStep("prod-10", prod10, "prod", 10, ["healthcheck"]);

// prod-50: shift to 50% and run the heavier checks. Same auto-promoting shape as prod-10; the
// healthcheck waits 30s (see jobs/healthcheck.sh) to let the candidate soak before checking.
const prod50 = new delivery.Stage("prod-50", {
  pipeline,
  from: [prod10],
  when: delivery.anyOfOutput({
    rules: [
      delivery.decisionOutput({
        description:
          "Jev checks the 50% step's preview for data loss, downtime risk and wider public access.",
        questions: previewQuestions,
      }),
      delivery.approvalOutput({ name: "human-review" }),
    ],
  }),
});
rolloutStep("prod-50", prod50, "prod", 50, ["healthcheck", "loadtest"]);

// prod-100: full cutover, same shape as prod-10. Jev auto-promotes a safe cutover; a person can
// approve release-signoff to override a denial.
const prod100 = new delivery.Stage("prod-100", {
  pipeline,
  from: [prod50],
  when: delivery.anyOfOutput({
    rules: [
      delivery.decisionOutput({
        description:
          "Jev checks the final cutover's preview for data loss, downtime risk and wider public access.",
        questions: previewQuestions,
      }),
      delivery.approvalOutput({ name: "release-signoff" }),
    ],
  }),
});
const prod100Step = rolloutStep("prod-100", prod100, "prod", 100, [
  "healthcheck",
]);

// Record the version and release now serving all of production as last known good.
const recordLive = new delivery.Job(
  "prod-100-record-live",
  {
    stage: prod100,
    source: code,
    directory: "jobs",
    command: "sh record-live.sh",
    environment: {
      LIVE: prod100Step.service.outputs.apply(
        (o) =>
          `v${o["service"]["liveVersion"]}@${o["service"]["deployedRelease"]}`,
      ),
    },
  },
  { dependsOn: prod100Step.jobs },
);

new delivery.Artifact("live-release", {
  stage: prod100,
  value: recordLive.outputs.apply((o) => String(o["live"])),
});
