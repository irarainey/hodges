Review the effective settings, not the style of the file. Explain who or what reads the changed setting and give a before-and-after example from the evidence. If the consumer, schema, environment or override order isn't shown, distinguish what the file declares from what will actually take effect. Do not claim to have loaded or deployed it.

- Validity and effective settings: can the indicated consumer read the new value, with its type, nesting, units and precedence? A syntactically valid setting can still select the wrong behaviour.
- Access and exposure: does a changed binding, permission, credential reference or default change who can reach a resource? Explain the boundary without reproducing secret values.
- Consumer compatibility: do visible consumers, dependency constraints and supported environments still agree on names, versions and formats?
- Rollout and recovery: what happens at startup, during deployment or on rollback? Consider resource limits, persistent effects and fallbacks only where the evidence supports them.

A reordering with no change in effective values can be OK. A workflow command runs when its configured trigger fires; an example command in a string doesn't necessarily run. If a JSON or YAML file contains fixture data, translations or metadata rather than settings, follow the changed value to its visible consumer. Don't invent a deployment, secret or service outage.

For a Dockerfile or Containerfile, distinguish what happens while building the image from what happens when a container starts. For example, `RUN` executes during the build; `CMD` sets a runtime default. In a Compose file, a service's `command` can override that default. Explain the effective change without assuming an override file is used if the diff doesn't show it.
