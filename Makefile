SHELL := /bin/bash

COMPOSE_FILE := infra/docker-compose.yml
ENV_FILE := .env
COMPOSE_PROJECT ?= illamhelp
WEB_PORT ?= 3001
ACT_ARTIFACTS_DIR ?= .act-artifacts
ACT_EVENT_FILE ?= $(ACT_ARTIFACTS_DIR)/event.json
ACT_CONTAINER_ARCHITECTURE ?=
ACT_RUNNER_IMAGE ?= ghcr.io/catthehacker/ubuntu:act-24.04
ACT_JOB ?=
EXPO_HOST_MODE ?= localhost
COMPOSE := docker compose --project-name $(COMPOSE_PROJECT) --env-file $(ENV_FILE) -f $(COMPOSE_FILE)
MAVEN := mvn -f api-java/pom.xml
PNPM := COREPACK_HOME=$(CURDIR)/.tools/corepack corepack pnpm
KIND_CLUSTER ?= illamhelp
K8S_NAMESPACE ?= illamhelp
K8S_SECRET_NAME ?= illamhelp-secrets
K8S_API_SECRET_NAME ?= illamhelp-api-runtime
K8S_APP_RELEASE ?= illamhelp-app
K8S_INFRA_RELEASE ?= illamhelp
K8S_NETWORK_POLICY ?= false
K8S_APP_ROUTES = --set networkPolicy.enabled="$(K8S_NETWORK_POLICY)" \
	--set-string networkPolicy.infraRelease="$(K8S_INFRA_RELEASE)" \
	--set-string config.keycloakUrl="http://$(K8S_INFRA_RELEASE)-keycloak:8080" \
	--set-string ingress.keycloakServiceName="$(K8S_INFRA_RELEASE)-keycloak" \
	--set-string config.opaUrl="http://$(K8S_INFRA_RELEASE)-opa:8181" \
	--set-string config.minioEndpoint="http://$(K8S_INFRA_RELEASE)-minio:9000" \
	--set-string config.openSearchUrl="http://$(K8S_INFRA_RELEASE)-opensearch:9200" \
	--set-string config.clamavHost="$(K8S_CLAMAV_HOST)"
K8S_KEYCLOAK_PERSISTENCE ?=
K8S_IMAGE_TAG ?= local
K8S_API_TARGET ?= standard
K8S_API_TAG := $(K8S_IMAGE_TAG)$(if $(filter-out standard,$(K8S_API_TARGET)),-$(K8S_API_TARGET))
K8S_API_IMAGE ?= illamhelp/api:$(K8S_API_TAG)
K8S_CLAMAV_HOST ?= $(K8S_INFRA_RELEASE)-clamav
K8S_WEB_IMAGE ?= illamhelp/web:$(K8S_IMAGE_TAG)
K8S_ADMIN_IMAGE ?= illamhelp/admin:$(K8S_IMAGE_TAG)
K8S_PUBLIC_API_URL ?= http://localhost:4000/api
K8S_PUBLIC_GRPC_WEB_URL ?= http://localhost:9091
K8S_PUBLIC_WEB_URL ?= http://localhost:3000

VOLUME_BASENAMES := postgres_data redis_data minio_data nats_data opensearch_data clamav_data
KNOWN_VOLUME_PREFIXES := $(COMPOSE_PROJECT) infra illamhelp claude_proj
KNOWN_CONTAINERS := \
	illamhelp-postgres \
	illamhelp-redis \
	illamhelp-minio \
	illamhelp-minio-init \
	illamhelp-nats \
	illamhelp-opensearch \
	illamhelp-mailpit \
	illamhelp-keycloak \
	illamhelp-opa \
	illamhelp-clamav

.PHONY: init-env doctor preflight backend-preflight deps unit-test up up-core up-auth up-full keycloak-bootstrap down reset-backend logs
.PHONY: api-dev api-build api-start bruno-cli-install bruno-e2e
.PHONY: dev dev-web dev-admin dev-mobile dev-mobile-clear dev-mobile-reset dev-mobile-android dev-mobile-ios dev-mobile-web health
.PHONY: backend backend-start
.PHONY: prepare-lite backend-lite check-local-docker dev-lite-stop dev-simulators dev-mobile-ui dev-mobile-live
.PHONY: ui-install ui-test-web ui-test-admin ui-test-mobile ui-test
.PHONY: ci-local install-hooks validate-push
.PHONY: e2e-admin-setup e2e-admin-cleanup
.PHONY: clean clean-build
.PHONY: k8s-create k8s-build-load k8s-search-load k8s-up k8s-down k8s-logs k8s-status k8s-template k8s-port-forward k8s-smoke

init-env:
	@if [[ -f "$(ENV_FILE)" ]]; then \
		echo "$(ENV_FILE) already exists"; \
	else \
		cp .env.example "$(ENV_FILE)"; \
		echo "Created $(ENV_FILE) from .env.example"; \
	fi

doctor:
	./scripts/doctor.sh

preflight:
	./scripts/preflight.sh

backend-preflight:
	PREFLIGHT_SCOPE=backend ./scripts/preflight.sh

deps:
	$(PNPM) install

up: up-full

up-full:
	$(COMPOSE) up -d
	bash ./scripts/keycloak-dev-bootstrap.sh

up-core:
	$(COMPOSE) up -d postgres redis minio minio-init nats opa keycloak mailpit media-grpc-web
	@$(COMPOSE) up -d clamav || echo "ClamAV did not start. Media stays private until the scanner is available." >&2
	bash ./scripts/keycloak-dev-bootstrap.sh

up-auth:
	$(COMPOSE) up -d --force-recreate keycloak mailpit
	bash ./scripts/keycloak-dev-bootstrap.sh

keycloak-bootstrap:
	bash ./scripts/keycloak-dev-bootstrap.sh

down:
	$(COMPOSE) down -v --remove-orphans

reset-backend:
	@echo "Stopping stack and removing backend volumes/containers..."
	-$(COMPOSE) down -v --remove-orphans
	-for c in $(KNOWN_CONTAINERS); do docker rm -f "$$c" >/dev/null 2>&1 || true; done
	-for p in $(KNOWN_VOLUME_PREFIXES); do \
		for b in $(VOLUME_BASENAMES); do \
			docker volume rm -f "$${p}_$${b}" >/dev/null 2>&1 || true; \
		done; \
	done
	@echo "Backend reset complete."

logs:
	$(COMPOSE) logs -f --tail=200

api-dev:
	CORS_ORIGINS="$${CORS_ORIGINS:-http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001,http://localhost:3002,http://127.0.0.1:3002,http://localhost:3003,http://127.0.0.1:3003}" python3 scripts/run-api.py $(MAVEN) spring-boot:run

api-build:
	$(MAVEN) test package

api-start:
	python3 scripts/run-api.py java -jar api-java/target/api-0.1.0.jar

backend: backend-start

backend-start: backend-preflight up-core api-dev

# The local API runs scheduled retention jobs. Keep its lightweight database,
# issuer and object store separate from every existing development project.
# Compose shell variables normally take precedence over --env-file. Use the
# same credentials as the local API even after working in another environment.
LITE_COMPOSE := env -i PATH="$$PATH" HOME="$$HOME" DOCKER_CONTEXT="$${DOCKER_CONTEXT:-}" DOCKER_CONFIG="$${DOCKER_CONFIG:-$$HOME/.docker}" docker compose --project-name illamhelp-lite --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.lite.yml
LITE_SERVICES := postgres redis minio nats opa media-grpc-web clamav
check-local-docker:
	@[[ -z "$${DOCKER_HOST:-}" && "$$(docker context inspect --format '{{(index .Endpoints "docker").Host}}')" == unix://* ]] || \
	  { echo "Use a local Docker context and unset DOCKER_HOST for lightweight development."; exit 1; }

prepare-lite: check-local-docker
	PREFLIGHT_SCOPE=backend ./scripts/preflight.sh
	@set -e; containers="$$(docker ps -aq --filter label=com.docker.compose.project=illamhelp-lite)"; \
	volumes="$$(docker volume ls -q --filter name=illamhelp-lite_)"; \
	if [[ -n "$$containers$$volumes" ]]; then \
	  echo "Existing lightweight data found. See the recovery steps in infra/README.md before resuming."; exit 1; \
	fi
	$(LITE_COMPOSE) up --no-recreate --wait --wait-timeout 300 $(LITE_SERVICES) keycloak mailpit
	$(LITE_COMPOSE) up --no-deps --no-recreate --exit-code-from minio-init minio-init
	bash ./scripts/keycloak-dev-bootstrap.sh --lite

backend-lite: check-local-docker
	PREFLIGHT_SCOPE=backend ./scripts/preflight.sh
	$(LITE_COMPOSE) start --wait --wait-timeout 240 $(LITE_SERVICES) keycloak mailpit
	python3 scripts/run-api.py --lite $(MAVEN) spring-boot:run

# Mailpit has an in-memory inbox and shares Keycloak's network namespace.
dev-lite-stop: check-local-docker
	$(LITE_COMPOSE) stop --timeout -1 $(filter-out clamav,$(LITE_SERVICES))
	# The scanner image runs tail as PID 1 and ignores SIGTERM.
	$(LITE_COMPOSE) stop --timeout 30 clamav
	@echo "Left Keycloak and Mailpit alone to preserve the local inbox."

dev: preflight unit-test
	bash ./scripts/dev.sh

unit-test:
	@if [[ "$${SKIP_UNIT_TESTS:-0}" == "1" ]]; then \
		echo "Skipping unit tests (SKIP_UNIT_TESTS=1)."; \
	else \
		echo "Running unit tests before startup..."; \
		$(MAVEN) test; \
		$(PNPM) -r test; \
	fi

dev-web:
	@LOCK_FILE="$(CURDIR)/web/.next/dev/lock"; \
	if [[ -f "$$LOCK_FILE" ]]; then \
		LOCK_HOLDERS="$$(lsof -t "$$LOCK_FILE" 2>/dev/null | tr '\n' ' ' | xargs || true)"; \
		if [[ -n "$$LOCK_HOLDERS" ]]; then \
			echo "Next dev lock is held by PID(s): $$LOCK_HOLDERS"; \
			echo "Stopping existing web dev process(es)..."; \
			kill $$LOCK_HOLDERS >/dev/null 2>&1 || true; \
			sleep 1; \
			STILL_HOLDING="$$(lsof -t "$$LOCK_FILE" 2>/dev/null | tr '\n' ' ' | xargs || true)"; \
			if [[ -n "$$STILL_HOLDING" ]]; then \
				echo "Could not release Next dev lock. Force stop required: kill -9 $$STILL_HOLDING"; \
				exit 1; \
			fi; \
		fi; \
		echo "Removing stale Next lock: $$LOCK_FILE"; \
		rm -f "$$LOCK_FILE"; \
	fi; \
	PORT="$(WEB_PORT)"; \
	while lsof -iTCP:"$$PORT" -sTCP:LISTEN -n -P >/dev/null 2>&1; do \
		PORT=$$((PORT + 1)); \
	done; \
	if [[ "$$PORT" != "$(WEB_PORT)" ]]; then \
		echo "Port $(WEB_PORT) is busy; using $$PORT for web dev server."; \
	fi; \
	PORT="$$PORT" $(PNPM) --filter @illamhelp/web dev

dev-admin:
	@LOCK_FILE="$(CURDIR)/admin/.next/dev/lock"; \
	if [[ -f "$$LOCK_FILE" ]]; then \
		LOCK_HOLDERS="$$(lsof -t "$$LOCK_FILE" 2>/dev/null | tr '\n' ' ' | xargs || true)"; \
		if [[ -n "$$LOCK_HOLDERS" ]]; then \
			echo "Next admin dev lock is held by PID(s): $$LOCK_HOLDERS"; \
			echo "Stopping existing admin dev process(es)..."; \
			kill $$LOCK_HOLDERS >/dev/null 2>&1 || true; \
			sleep 1; \
			STILL_HOLDING="$$(lsof -t "$$LOCK_FILE" 2>/dev/null | tr '\n' ' ' | xargs || true)"; \
			if [[ -n "$$STILL_HOLDING" ]]; then \
				echo "Could not release Next admin lock. Force stop required: kill -9 $$STILL_HOLDING"; \
				exit 1; \
			fi; \
		fi; \
		echo "Removing stale Next admin lock: $$LOCK_FILE"; \
		rm -f "$$LOCK_FILE"; \
	fi; \
	PORT="$${ADMIN_PORT:-3003}"; \
	while lsof -iTCP:"$$PORT" -sTCP:LISTEN -n -P >/dev/null 2>&1; do \
		PORT=$$((PORT + 1)); \
	done; \
	if [[ "$$PORT" != "$${ADMIN_PORT:-3003}" ]]; then \
		echo "Port $${ADMIN_PORT:-3003} is busy; using $$PORT for admin dev server."; \
	fi; \
	PORT="$$PORT" $(PNPM) --filter @illamhelp/admin dev

dev-mobile:
	$(PNPM) --filter @illamhelp/mobile start -- --$(EXPO_HOST_MODE)

dev-simulators:
	python3 scripts/dev_simulators.py

dev-mobile-ui dev-mobile-live:
	python3 scripts/dev_simulators.py $(if $(filter dev-mobile-live,$@),--live,--ui)
	cd mobile && NODE_ENV=development node ../scripts/dev_metro.cjs

dev-mobile-clear:
	$(PNPM) --filter @illamhelp/mobile start -- --clear --$(EXPO_HOST_MODE)

dev-mobile-reset:
	rm -rf mobile/.expo
	$(PNPM) --filter @illamhelp/mobile start -- --clear --$(EXPO_HOST_MODE)

dev-mobile-android:
	$(PNPM) --filter @illamhelp/mobile android

dev-mobile-ios:
	$(PNPM) --filter @illamhelp/mobile ios

dev-mobile-web:
	$(PNPM) --filter @illamhelp/mobile web

health:
	curl -fsS http://localhost:4000/api/health

bruno-cli-install:
	npm install -g @usebruno/cli

bruno-e2e: backend-preflight up-core
	bash ./scripts/run-with-e2e-admin-env.sh bash ./scripts/run-bruno-e2e.sh

e2e-admin-setup:
	bash ./scripts/e2e-admin-setup.sh

e2e-admin-cleanup:
	bash ./scripts/e2e-admin-cleanup.sh

ui-install:
	$(PNPM) run test:ui:install

ui-test-web: preflight up-core
	PW_REUSE_EXISTING_SERVERS="$${PW_REUSE_EXISTING_SERVERS:-true}" PW_AUTH_RATE_LIMIT_MAX="$${PW_AUTH_RATE_LIMIT_MAX:-2000}" $(PNPM) run test:ui:web

ui-test-admin: preflight up-core
	PW_REUSE_EXISTING_SERVERS="$${PW_REUSE_EXISTING_SERVERS:-true}" PW_AUTH_RATE_LIMIT_MAX="$${PW_AUTH_RATE_LIMIT_MAX:-2000}" $(PNPM) run test:ui:admin

ui-test-mobile: preflight up-core
	PW_REUSE_EXISTING_SERVERS="$${PW_REUSE_EXISTING_SERVERS:-true}" PW_AUTH_RATE_LIMIT_MAX="$${PW_AUTH_RATE_LIMIT_MAX:-2000}" $(PNPM) run test:ui:mobile

ui-test: preflight up-core
	$(PNPM) run test:ui

install-hooks:
	bash scripts/install-pre-push.sh

validate-push:
	bash scripts/validate-push.sh

ci-local:
	@command -v act >/dev/null 2>&1 || { \
		echo "'act' is required. Install it first (https://github.com/nektos/act)."; \
		exit 1; \
	}
	@mkdir -p "$(ACT_ARTIFACTS_DIR)"
	@umask 077; \
	node -e 'const repo = {name:"illamhelp",full_name:"gidhin1/illamhelp",owner:{login:"gidhin1"},private:true,visibility:"private",fork:false}; console.log(JSON.stringify({number:1,action:"synchronize",repository:repo,pull_request:{head:{ref:"local-ci",repo},base:{ref:"main"}}}));' > "$(ACT_EVENT_FILE)"; \
	ARGS=(); \
	if [[ -n "$(ACT_CONTAINER_ARCHITECTURE)" ]]; then \
		ARGS+=(--container-architecture "$(ACT_CONTAINER_ARCHITECTURE)"); \
	elif [[ "$$(uname -s)" == "Darwin" && "$$(uname -m)" == "arm64" ]]; then \
		ARGS+=(--container-architecture "linux/arm64"); \
	fi; \
	if [[ -n "$(ACT_JOB)" ]]; then ARGS+=(-j "$(ACT_JOB)"); fi; \
	if [[ -n "$${ACT_GITHUB_TOKEN:-}" ]]; then ARGS+=(-s GITHUB_TOKEN); fi; \
	GITHUB_TOKEN="$${ACT_GITHUB_TOKEN:-}" act pull_request -W .github/workflows/ci.yml -P "ubuntu-latest=$(ACT_RUNNER_IMAGE)" --artifact-server-path "$(ACT_ARTIFACTS_DIR)" -e "$(ACT_EVENT_FILE)" --env-file /dev/null --secret-file /dev/null --var-file /dev/null "$${ARGS[@]}" --rm
	@echo "Local CI artifacts saved in: $(ACT_ARTIFACTS_DIR)"

k8s-create:
	@command -v kind >/dev/null 2>&1 || { echo "'kind' is required for k8s-create."; exit 1; }
	@if kind get clusters | grep -qx "$(KIND_CLUSTER)"; then \
		echo "kind cluster '$(KIND_CLUSTER)' already exists."; \
	else \
		kind create cluster --name "$(KIND_CLUSTER)"; \
	fi

k8s-build-load:
	@command -v docker >/dev/null 2>&1 || { echo "'docker' is required for k8s-build-load."; exit 1; }
	@command -v kind >/dev/null 2>&1 || { echo "'kind' is required for k8s-build-load."; exit 1; }
	docker build --target "$(K8S_API_TARGET)" -f infra/docker/api.Dockerfile -t "$(K8S_API_IMAGE)" .
	docker build -f infra/docker/web.Dockerfile \
		--build-arg NEXT_PUBLIC_API_BASE_URL="$(K8S_PUBLIC_API_URL)" \
		--build-arg NEXT_PUBLIC_MEDIA_GRPC_WEB_URL="$(K8S_PUBLIC_GRPC_WEB_URL)" \
		-t "$(K8S_WEB_IMAGE)" .
	docker build -f infra/docker/admin.Dockerfile \
		--build-arg NEXT_PUBLIC_API_BASE_URL="$(K8S_PUBLIC_API_URL)" \
		--build-arg NEXT_PUBLIC_MEDIA_GRPC_WEB_URL="$(K8S_PUBLIC_GRPC_WEB_URL)" \
		--build-arg NEXT_PUBLIC_WEB_APP_URL="$(K8S_PUBLIC_WEB_URL)" \
		-t "$(K8S_ADMIN_IMAGE)" .
	kind load docker-image --name "$(KIND_CLUSTER)" "$(K8S_API_IMAGE)" "$(K8S_WEB_IMAGE)" "$(K8S_ADMIN_IMAGE)"

# Only needed before enabling opensearch.enabled in the local infrastructure chart.
k8s-search-load:
	@command -v kind >/dev/null 2>&1 || { echo "'kind' is required for k8s-search-load."; exit 1; }
	@kind get clusters | grep -Fxq -- "$(KIND_CLUSTER)" || { echo "Run make k8s-create first."; exit 1; }
	@image="$$(bash scripts/build-search-image.sh)" && kind load docker-image --name "$(KIND_CLUSTER)" "$$image"

k8s-template:
	@command -v helm >/dev/null 2>&1 || { echo "'helm' is required for k8s-template."; exit 1; }
	helm lint charts/illamhelp-local-infra charts/illamhelp-app
	helm template "$(K8S_INFRA_RELEASE)" charts/illamhelp-local-infra --namespace "$(K8S_NAMESPACE)" --set mailpit.enabled=true >/tmp/illamhelp-local-infra.yaml
	helm template "$(K8S_APP_RELEASE)" charts/illamhelp-app --namespace "$(K8S_NAMESPACE)" $(K8S_APP_ROUTES) >/tmp/illamhelp-app.yaml
	python3 -B tests/helm/check_workloads.py
	@echo "Rendered manifests: /tmp/illamhelp-local-infra.yaml and /tmp/illamhelp-app.yaml"

k8s-up:
	@command -v kubectl >/dev/null 2>&1 || { echo "'kubectl' is required for k8s-up."; exit 1; }
	@command -v helm >/dev/null 2>&1 || { echo "'helm' is required for k8s-up."; exit 1; }
	@command -v kind >/dev/null 2>&1 || { echo "'kind' is required for k8s-up."; exit 1; }
	@kind get clusters | grep -qx "$(KIND_CLUSTER)" || { echo "kind cluster '$(KIND_CLUSTER)' does not exist. Run: make k8s-create"; exit 1; }
	kind export kubeconfig --name "$(KIND_CLUSTER)"
	kubectl create namespace "$(K8S_NAMESPACE)" --dry-run=client -o yaml | kubectl apply -f -
	K8S_NAMESPACE="$(K8S_NAMESPACE)" K8S_INFRA_RELEASE="$(K8S_INFRA_RELEASE)" K8S_SECRET_NAME="$(K8S_SECRET_NAME)" K8S_API_SECRET_NAME="$(K8S_API_SECRET_NAME)" bash scripts/k8s-local-secret.sh
	helm upgrade --install "$(K8S_INFRA_RELEASE)" charts/illamhelp-local-infra --namespace "$(K8S_NAMESPACE)" --set-string secrets.name="$(K8S_SECRET_NAME)" --set-string runtimeSecretName="$(K8S_API_SECRET_NAME)" \
		--set mailpit.enabled=true \
		$(if $(K8S_KEYCLOAK_PERSISTENCE),--set keycloak.persistence.enabled="$(K8S_KEYCLOAK_PERSISTENCE)") \
		--wait --timeout=12m
	helm upgrade --install "$(K8S_APP_RELEASE)" charts/illamhelp-app --namespace "$(K8S_NAMESPACE)" \
		--set-string secrets.name="$(K8S_API_SECRET_NAME)" \
		--set-string api.runtimeSecretRevision="$$(kubectl get secret "$(K8S_API_SECRET_NAME)" -n "$(K8S_NAMESPACE)" -o jsonpath='{.metadata.resourceVersion}')" \
		$(if $(filter visual,$(K8S_API_TARGET)),--values charts/illamhelp-app/values-visual.yaml) \
		--set images.api.repository=illamhelp/api \
		--set-string images.api.tag="$(K8S_API_TAG)" \
		$(K8S_APP_ROUTES) \
		--set images.web.repository=illamhelp/web \
		--set images.web.tag="$(K8S_IMAGE_TAG)" \
		--set images.admin.repository=illamhelp/admin \
		--set images.admin.tag="$(K8S_IMAGE_TAG)" \
		--set global.imagePullPolicy=IfNotPresent \
		--wait --timeout=8m
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-api --namespace "$(K8S_NAMESPACE)" --timeout=180s
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-scanner --namespace "$(K8S_NAMESPACE)" --timeout=180s
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-cleanup --namespace "$(K8S_NAMESPACE)" --timeout=180s
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-web --namespace "$(K8S_NAMESPACE)" --timeout=180s
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-admin --namespace "$(K8S_NAMESPACE)" --timeout=180s
	kubectl rollout status deployment/"$(K8S_APP_RELEASE)"-envoy --namespace "$(K8S_NAMESPACE)" --timeout=180s

k8s-status:
	kubectl get pods,svc,ingress --namespace "$(K8S_NAMESPACE)"

k8s-logs:
	kubectl logs --namespace "$(K8S_NAMESPACE)" --selector app.kubernetes.io/instance="$(K8S_APP_RELEASE)" --all-containers=true --max-log-requests=20 --tail=200 -f

k8s-port-forward:
	@echo "Web:   http://localhost:3000"
	@echo "Admin: http://localhost:3003"
	@echo "API:   http://localhost:4000/api/health"
	@echo "gRPC:  http://localhost:9091"
	@echo "Press Ctrl-C to stop all port-forwards."
	@K8S_NAMESPACE="$(K8S_NAMESPACE)" K8S_APP_RELEASE="$(K8S_APP_RELEASE)" bash scripts/k8s-port-forward.sh

k8s-smoke:
	helm test "$(K8S_APP_RELEASE)" --namespace "$(K8S_NAMESPACE)" --logs

k8s-down:
	-helm uninstall "$(K8S_APP_RELEASE)" --namespace "$(K8S_NAMESPACE)"
	-helm uninstall "$(K8S_INFRA_RELEASE)" --namespace "$(K8S_NAMESPACE)"
	-kind delete cluster --name "$(KIND_CLUSTER)"

clean: clean-build

clean-build:
	@echo "Removing generated build/test artifacts..."
	@rm -rf \
		api-java/target \
		dist \
		test-results \
		tests/playwright/reports \
		.act-artifacts \
		admin/.next \
		web/.next \
		mobile/.expo \
		mobile/artifacts \
		mobile/android/build \
		mobile/ios/build \
		admin/tsconfig.tsbuildinfo \
		web/tsconfig.tsbuildinfo \
		mobile/tsconfig.tsbuildinfo
	@echo "Clean complete."
