package com.illamhelp.api;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.illamhelp.api.proto.media.MediaApiProto;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.TestPropertySource;

@EnabledIfEnvironmentVariable(named = "PEOPLE_TEST_DB_PORT", matches = "[0-9]+")
@TestPropertySource(properties = {"springdoc.api-docs.enabled=true", "springdoc.api-docs.path=/api/openapi"})
class ApiBoundaryHttpTest extends MemberHttpContract {
  private static final String CLIENT = "illamhelp-member-web";

  @DisplayName("TC-INT-004-A Reject malformed inputs without reflecting private values or stack details")
  @Test void errorEnvelope() throws Exception {
    UUID id = UUID.randomUUID();
    member(id, "bad_input_" + id.toString().substring(0, 8), "Synthetic");
    identity(id, CLIENT);
    try {
      for (var reply : java.util.List.of(
          patch(CLIENT, "/profiles/me", "{\"editToken\":\"private-marker\""),
          patch(CLIENT, "/profiles/me", "{\"phone\":{\"nested\":\"private-marker\"}}"),
          get(CLIENT, "/profiles/me/sharing-impact"))) {
        assertThat(reply.statusCode()).isEqualTo(400);
        assertThat(reply.body()).doesNotContain("private-marker", "Exception", "java.", "org.springframework");
        assertThat(json.readTree(reply.body()).path("code").asText()).isEqualTo("INVALID_REQUEST");
      }
      var invalidNumber = get(CLIENT, "/jobs/search?limit=private-marker");
      assertThat(invalidNumber.statusCode()).isEqualTo(400);
      assertThat(invalidNumber.body()).doesNotContain("private-marker", "Exception");
      assertThat(json.readTree(invalidNumber.body()).path("code").asText()).isEqualTo("INVALID_INPUT");
      var bad = patch(CLIENT, "/profiles/me", """
          {"firstName":"x","phone":"private-marker","email":"private-marker"}
          """);
      assertThat(bad.statusCode()).isEqualTo(400);
      assertThat(bad.body()).doesNotContain("private-marker", "regexp", "pattern", "Exception");
      var errors = json.readTree(bad.body());
      assertThat(errors.path("code").asText()).isEqualTo("INVALID_INPUT");
      assertThat(errors.path("message").isArray()).isTrue();
      assertThat(errors.path("message").size()).isGreaterThanOrEqualTo(3);
      assertThat(database.queryForObject("SELECT first_name FROM profiles WHERE user_id=?", String.class, id))
          .isEqualTo("Synthetic");
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
  }

  @DisplayName("TC-INT-005-X Review the generated HTTP and RPC contracts before promotion")
  @Test void generatedContract() throws Exception {
    UUID id = UUID.randomUUID();
    member(id, "contract_" + id.toString().substring(0, 8), "Synthetic");
    identity(id, CLIENT);
    JsonNode spec;
    try {
      var reply = get(CLIENT, "/openapi");
      assertThat(reply.statusCode()).isEqualTo(200);
      spec = json.readTree(reply.body());
    } finally {
      database.update("DELETE FROM users WHERE id=?", id);
    }
    var shapes = new TreeMap<String, String>();
    spec.path("components").path("schemas").fields().forEachRemaining(entry -> {
      var model = entry.getValue();
      var fields = new TreeMap<String, String>();
      model.path("properties").fields().forEachRemaining(field -> {
        boolean required = java.util.stream.StreamSupport.stream(model.path("required").spliterator(), false).anyMatch(key -> key.asText().equals(field.getKey()));
        fields.put(field.getKey() + (required ? "!" : ""), shape(field.getValue()));
      });
      shapes.put("HTTP " + entry.getKey(), fields.isEmpty() ? shape(model) : fields.toString());
    });
    spec.path("paths").fields().forEachRemaining(path -> path.getValue().fields().forEachRemaining(method -> {
      var op = method.getValue();
      var bindings = new TreeMap<String, String>();
      for (var parameter : op.path("parameters")) {
        bindings.put(parameter.path("in").asText() + "." + parameter.path("name").asText()
            + (parameter.path("required").asBoolean() ? "!" : ""), shape(parameter.path("schema")));
      }
      var body = op.path("requestBody");
      if (!body.isMissingNode()) bindings.put("body" + (body.path("required").asBoolean() ? "!" : ""), content(body));
      op.path("responses").fields().forEachRemaining(result ->
          bindings.put("response." + result.getKey(), content(result.getValue())));
      shapes.put("Route " + method.getKey().toUpperCase(java.util.Locale.ROOT) + " " + path.getKey(), bindings.toString());
    }));
    var proto = MediaApiProto.getDescriptor();
    for (var type : proto.getEnumTypes()) {
      shapes.put("Enum " + type.getName(), type.getValues().stream()
          .map(value -> value.getName() + "=" + value.getNumber()).collect(Collectors.joining(", ")));
    }
    for (var type : proto.getMessageTypes()) {
      var fields = new ArrayList<String>();
      for (var field : type.getFields()) {
        String name = switch (field.getJavaType()) {
          case MESSAGE -> field.getMessageType().getName();
          case ENUM -> field.getEnumType().getName();
          default -> field.getType().name();
        };
        fields.add(field.getNumber() + " " + field.getName() + ":" + name
            + (field.isRepeated() ? "[]" : field.hasPresence() ? "?" : ""));
      }
      shapes.put("Message " + type.getName(), String.join(", ", fields));
    }
    for (var service : proto.getServices()) {
      for (var method : service.getMethods()) {
        shapes.put("RPC " + service.getFullName() + "." + method.getName(),
            method.getInputType().getName() + " -> " + method.getOutputType().getName());
      }
    }

    List<String> generated = shapes.entrySet().stream().map(e -> e.getKey() + " " + e.getValue()).toList();
    Path output = Path.of("target/observed-interfaces.txt");
    Files.write(output, generated);
    List<String> reviewed = Files.readAllLines(Path.of("../docs/qa/interface-shapes.md")).stream()
        .filter(line -> line.matches("^(HTTP|Route|RPC|Message|Enum) .*")).toList();
    assertThat(generated).as("Compare target/observed-interfaces.txt with the reviewed contract").isEqualTo(reviewed);
  }

  private static String content(JsonNode node) {
    var media = new TreeMap<String, String>();
    node.path("content").fields().forEachRemaining(entry ->
        media.put(entry.getKey(), shape(entry.getValue().path("schema"))));
    return media.toString();
  }

  // Strip examples and presentation metadata. Retain validation, types and nullability.
  private static String shape(JsonNode schema) {
    if (!schema.isObject()) return schema.toString();
    var attributes = new TreeMap<String, String>();
    schema.fields().forEachRemaining(entry -> {
      if (!List.of("description", "title", "example", "examples").contains(entry.getKey())) {
        attributes.put(entry.getKey(), shape(entry.getValue()).replace("#/components/schemas/", ""));
      }
    });
    if (attributes.size() == 1 && attributes.containsKey("$ref")) return attributes.get("$ref");
    if (attributes.size() == 1 && attributes.containsKey("type")) return attributes.get("type");
    return attributes.toString();
  }
}
