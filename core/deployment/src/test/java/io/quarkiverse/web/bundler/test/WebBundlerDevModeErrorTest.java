package io.quarkiverse.web.bundler.test;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.awaitility.Awaitility.await;
import static org.hamcrest.MatcherAssert.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CopyOnWriteArrayList;

import org.jboss.shrinkwrap.api.ShrinkWrap;
import org.jboss.shrinkwrap.api.asset.StringAsset;
import org.jboss.shrinkwrap.api.spec.JavaArchive;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;

import io.quarkus.test.QuarkusDevModeTest;
import io.restassured.RestAssured;

public class WebBundlerDevModeErrorTest {

    @RegisterExtension
    static final QuarkusDevModeTest test = new QuarkusDevModeTest()
            .setArchiveProducer(() -> ShrinkWrap.create(JavaArchive.class)
                    .addAsResource("dev", "web")
                    .addAsResource(new StringAsset("quarkus.http.port=0\nquarkus.http.root-path=/foo/bar\n"),
                            "application.properties"));

    @Test
    public void testBundlingErrorSseAndOverlay() {
        RestAssured.basePath = "";
        RestAssured.given().get("/foo/bar/static/bundle/app.js").then()
                .statusCode(200)
                .body(containsString("web-bundler-error-overlay"))
                .body(containsString("bundling-error"));

        CopyOnWriteArrayList<String> sseLines = new CopyOnWriteArrayList<>();
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + RestAssured.port + "/foo/bar/web-bundler/live"))
                .header("Accept", "text/event-stream").GET().build();
        Thread sseThread = new Thread(() -> {
            try {
                var resp = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
                        .send(req, HttpResponse.BodyHandlers.ofInputStream());
                assertEquals(200, resp.statusCode());
                try (var reader = new BufferedReader(new InputStreamReader(resp.body(), StandardCharsets.UTF_8))) {
                    for (String line; (line = reader.readLine()) != null;) {
                        sseLines.add(line);
                    }
                }
            } catch (Exception ignored) {
            }
        }, "sse-test-reader");
        sseThread.setDaemon(true);
        sseThread.start();
        try {
            await().pollInterval(100, MILLISECONDS).atMost(10, SECONDS)
                    .untilAsserted(() -> assertThat(String.join("\n", sseLines), containsString("event: connect")));

            test.modifyResourceFile("web/app.js", s -> "const broken = ;");
            await().pollInterval(200, MILLISECONDS).atMost(10, SECONDS).untilAsserted(() -> {
                String out = String.join("\n", sseLines);
                assertThat(out, containsString("event: bundling-error"));
                assertThat(out, containsString("\"errors\":[\""));
                assertThat(out, containsString("Unexpected"));
            });
            RestAssured.given().get("/foo/bar/").then().statusCode(500)
                    .body(containsString("Quarkus Web Bundler Error"));

            test.modifyResourceFile("web/app.js", s -> "console.log(\"Recovered!\");");
            await().pollInterval(200, MILLISECONDS).atMost(10, SECONDS).untilAsserted(() -> {
                String out = String.join("\n", sseLines);
                String afterError = out.substring(out.indexOf("event: bundling-error"));
                assertThat(afterError, containsString("event: bundling-ok"));
                assertThat(afterError, containsString("event: change"));
            });
            await().pollInterval(300, MILLISECONDS).atMost(10, SECONDS)
                    .untilAsserted(() -> RestAssured.given().get("/foo/bar/static/bundle/app.js").then()
                            .statusCode(200).body(containsString("console.log(\"Recovered!\");")));
        } finally {
            sseThread.interrupt();
        }
    }
}
