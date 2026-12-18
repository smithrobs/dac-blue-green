# Blue/green Delivery pipeline

A Pulumi Delivery pipeline that takes every merge to `main` through staging, then shifts production traffic to the new release in three steps: 10%, 50%, then 100%. Before each production step, an AI decision gate scores the stack's preview and promotes the change if it looks safe. A person approves only to override a denial. Health and load checks run after each step, and a failing check stops the rollout with the previous version still serving.

This bundle contains the pipeline and its check scripts. You supply the service it deploys.

```
pipeline/   the Delivery program (index.ts) and its project files
jobs/       healthcheck.sh, loadtest.sh, record-live.sh
```

## What you need

1. Pulumi CLI 3.277.0 or later and Node.js 22, in an organization with Delivery and Approvals enabled.
2. A GitHub repo with `pipeline/` and `jobs/` at its root, and a GitHub integration in your Pulumi org for the account that owns it. In `pipeline/index.ts`, `repository` is GitHub's `<owner>/<repo>`: replace `<GITHUB-OWNER>` with the GitHub user or organization that owns the repo, and change `blue-green-delivery-demo` if your repo has a different name.
3. A Pulumi project in `service/` with two stacks, `<org>/service/staging` and `<org>/service/prod`. The pipeline sets two config values on it and reads four outputs back:

   | Config in | Meaning |
   | --- | --- |
   | `percent` | share of traffic the new release should get (100 on staging) |
   | `commit` | the git commit being released |

   | Output | Used by |
   | --- | --- |
   | `candidateUrl` | URL that reaches only the new release; `healthcheck.sh` calls `<candidateUrl>/health` |
   | `url` | live URL that splits traffic between versions; `loadtest.sh` sends 50 requests to it |
   | `liveVersion` | version serving production; recorded at 100% |
   | `deployedRelease` | the commit now deployed; recorded at 100% |

   `<candidateUrl>/health` must return JSON containing `"commit":"<commit>"`, or the health check fails. `url` only has to return HTTP 200, but if its body includes the commit the same way, the load test reports how many requests the new release served.
4. Cloud credentials for the service stacks, for example an ESC environment imported in each `Pulumi.<stack>.yaml`.
5. Access for the pipeline's own identity. Pipelines run as a generated service principal (here "Delivery blue-green-delivery main", under Settings > Identities), not as you. Give it write on both service stacks and open on any ESC environment they import. Without it, runs fail with `unknown stack`.

## Register it

```sh
cd pipeline
pulumi install
pulumi stack init <org>/blue-green-delivery/main
pulumi delivery register --yes --stack <org>/blue-green-delivery/main
```

`pulumi install` generates the Delivery SDK from the `packages` entry in `Pulumi.yaml`. Registering doesn't start a run, and an exit code of 10 is normal. A push to `main` that touches `service/`, `jobs/` or `pipeline/` starts one.

A service's first release goes straight to 100% because there's no live version yet to split against. To see a step fail, commit an empty `jobs/unhealthy` file; the next release stops at its first production step.
