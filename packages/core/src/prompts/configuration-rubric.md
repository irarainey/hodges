Review the effective settings, not the style of the file. Explain who or what reads the changed setting and give a before-and-after example from the evidence. If the consumer, schema, environment or override order isn't shown, distinguish what the file declares from what will actually take effect. Do not claim to have loaded or deployed it.

- Validity and effective settings: can the indicated consumer read the new value, with its type, nesting, units and precedence? A syntactically valid setting can still select the wrong behaviour.
- Access and exposure: does a changed binding, permission, credential reference or default change who can reach a resource? Explain the boundary without reproducing secret values.
- Consumer compatibility: do visible consumers, dependency constraints and supported environments still agree on names, versions and formats? A `.python-version` file requests an interpreter version; it does not prove which version CI or production uses.
- Rollout and recovery: what happens at startup, during deployment or on rollback? Consider resource limits, persistent effects and fallbacks only where the evidence supports them.

A reordering with no change in effective values can be OK. A workflow command runs when its configured trigger fires; an example command in a string doesn't necessarily run. If a JSON or YAML file contains fixture data, translations or metadata rather than settings, follow the changed value to its visible consumer. Don't invent a deployment, secret or service outage.

An unrecognised file uses this scorecard by default. A version marker or example can declare a value without activating it. Do not assume a tool loads the file unless the evidence shows that.

For a Dockerfile or Containerfile, distinguish what happens while building the image from what happens when a container starts. For example, `RUN` executes during the build; `CMD` sets a runtime default. In a Compose file, a service's `command` can override that default. Explain the effective change without assuming an override file is used if the diff doesn't show it.

For ignore files, explain what the consuming tool includes or excludes after the change. Account for negation, rule order and directory scope. Docker ignore rules affect the build context; Git ignore rules do not untrack already tracked files. Do not claim sensitive files exist without evidence.

For JavaScript or TypeScript configuration modules, trace the exported settings to the tool that loads them. Distinguish code that runs when the configuration loads from hooks the tool invokes later.
