# Keep the security plugin and the upstream non-root user. Retire this patch
# when the official image ships a fixed Kafka client and passes the same scan.
FROM opensearchproject/opensearch:3.10.1@sha256:e4376b22e50c281676aba06a35eefcb28c6481d956ac751c71f2a4551eb4a108
ADD --checksum=sha256:edaf0818414a61a98d1d2e58d6966be8c9f780cef6ded2ffbab10dd841b2bfb8 --chmod=0444 \
    https://repo.maven.apache.org/maven2/org/apache/kafka/kafka-clients/4.3.2/kafka-clients-4.3.2.jar \
    /usr/share/opensearch/plugins/opensearch-security/kafka-clients-4.3.2.jar
RUN set -eu; cd /usr/share/opensearch/plugins/opensearch-security; \
    test -s kafka-clients-4.3.1.jar; rm kafka-clients-4.3.1.jar; \
    test "$(echo kafka-clients-*.jar)" = kafka-clients-4.3.2.jar; \
    test -r kafka-clients-4.3.2.jar
