package edu.usm.ppdk;

import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import edu.usm.ppdk.infrastructure.adapter.port.ContentResourceVerifier;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import javax.sound.sampled.AudioSystem;
import javax.sound.sampled.AudioFormat;
import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

/** 对实际随包素材做跨 Python/Java 摘要与完整 WAV 解码，完全不依赖数据库。 */
class ContentAssetsTest {
    @Test void allShippedDefinitionsMatchCanonicalDigestsAndOneHundredRealAssets() throws Exception {
        var loader = getClass().getClassLoader();
        var mapper = JsonMapper.builder().build();
        Map<?, ?> source;
        try (var input = loader.getResourceAsStream("seed/activities.json")) {
            assertNotNull(input);
            source = mapper.readValue(input, Map.class);
        }
        var definitions = (List<?>)source.get("activities");
        assertEquals(6, definitions.size());
        var codec = new ActivityDefinitionCodec();
        var verifier = new ContentResourceVerifier(loader);
        int items = 0, resources = 0, wavs = 0, msPacks = 0;
        for (Object definition : definitions) {
            var activity = codec.read(mapper.writeValueAsString(definition));
            assertEquals(activity.digest(), codec.read(codec.write(activity)).digest());
            verifier.verify(activity);
            if ("ms".equals(activity.locale())) msPacks++;
            items += activity.itemCount(); resources += activity.resources().size();
            for (var resource : activity.resources()) {
                if (!resource.mediaType().equals("audio/wav")) continue;
                wavs++;
                try (var input = loader.getResourceAsStream("static" + resource.url())) {
                    assertNotNull(input, "Missing WAV resource " + resource.url());
                    byte[] data = input.readAllBytes();
                    try (var audio = AudioSystem.getAudioInputStream(new ByteArrayInputStream(data))) {
                        assertEquals(AudioFormat.Encoding.PCM_SIGNED, audio.getFormat().getEncoding());
                        assertEquals(16, audio.getFormat().getSampleSizeInBits());
                        assertEquals(44100, audio.getFormat().getSampleRate());
                        assertEquals(1, audio.getFormat().getChannels());
                        byte[] pcm = audio.readAllBytes();
                        assertEquals(audio.getFrameLength() * audio.getFormat().getFrameSize(), pcm.length);
                        assertTrue(pcm.length > 0);
                        boolean nonzero = false;
                        for (byte sample : pcm) nonzero |= sample != 0;
                        assertTrue(nonzero);
                    }
                }
            }
        }
        assertEquals(25, items); assertEquals(100, resources); assertEquals(25, wavs); assertEquals(1, msPacks);
    }

    @Test void washHandsVisualsMatchCoordinatedHashesAndHaveDistinctWetVsRinseMotifs() throws Exception {
        var loader = getClass().getClassLoader();
        byte[] c1Bytes, c3Bytes;
        try (var in = loader.getResourceAsStream("static/content/daily-sequences/v1/wash-hands-c1.svg")) {
            assertNotNull(in); c1Bytes = in.readAllBytes();
        }
        try (var in = loader.getResourceAsStream("static/content/daily-sequences/v1/wash-hands-c3.svg")) {
            assertNotNull(in); c3Bytes = in.readAllBytes();
        }
        assertEquals(796, c1Bytes.length);
        assertEquals("65e9b64f65bcd266f49eebb5bb500347a8c569f9c288c02b4b8e64c597c8b2f9", ActivityDefinitionCodec.sha256(c1Bytes));
        assertEquals(1172, c3Bytes.length);
        assertEquals("24da13df6cf1853ffb18c5d98e64ec0ee277befda5bdd016d6795b9243d394e0", ActivityDefinitionCodec.sha256(c3Bytes));
        String c1 = new String(c1Bytes, java.nio.charset.StandardCharsets.UTF_8);
        String c3 = new String(c3Bytes, java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(c1.contains("<title>Wet hands</title>"));
        assertFalse(c1.contains("<circle"));
        assertTrue(c3.contains("<title>Rinse hands</title>"));
        assertTrue(c3.contains("<circle") && c3.contains("#e8f7fb") && c3.contains("#73c7eb"));
    }

    @Test void allBilingualMalayLocalizationsMatchDigestsAudioAndEnglishIsomorphism() throws Exception {
        var loader = getClass().getClassLoader();
        var mapper = JsonMapper.builder().build();
        Map<?, ?> enSource, msSource;
        try (var input = loader.getResourceAsStream("seed/activities.json")) {
            assertNotNull(input);
            enSource = mapper.readValue(input, Map.class);
        }
        try (var input = loader.getResourceAsStream("seed/activities_ms.json")) {
            assertNotNull(input);
            msSource = mapper.readValue(input, Map.class);
        }
        var codec = new ActivityDefinitionCodec();
        var verifier = new ContentResourceVerifier(loader);
        var enById = new java.util.HashMap<String, edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate>();
        for (Object def : (List<?>) enSource.get("activities")) {
            var a = codec.read(mapper.writeValueAsString(def));
            enById.put(a.key().id(), a);
        }
        var msDefs = (List<?>) msSource.get("activities");
        assertEquals(5, msDefs.size());
        int items = 0, wavs = 0, svgs = 0;
        for (Object def : msDefs) {
            var ms = codec.read(mapper.writeValueAsString(def));
            assertEquals("ms", ms.locale());
            assertEquals(ms.digest(), codec.read(codec.write(ms)).digest());
            verifier.verify(ms);
            var en = enById.get(ms.key().id());
            assertNotNull(en);
            assertEquals(en.type(), ms.type());
            assertEquals(en.itemCount(), ms.itemCount());
            for (int i = 0; i < en.items().size(); i++) {
                assertEquals(en.items().get(i).id(), ms.items().get(i).id());
                assertEquals(en.items().get(i).options().stream().map(o -> o.id() + ":" + o.imageUrl()).toList(),
                        ms.items().get(i).options().stream().map(o -> o.id() + ":" + o.imageUrl()).toList());
            }
            items += ms.itemCount();
            for (var resource : ms.resources()) {
                if ("audio/wav".equals(resource.mediaType())) {
                    assertTrue(resource.url().endsWith("-ms.wav"), "Expected -ms.wav audio URL: " + resource.url());
                    wavs++;
                    try (var input = loader.getResourceAsStream("static" + resource.url())) {
                        assertNotNull(input, "Missing BM WAV resource " + resource.url());
                        try (var audio = AudioSystem.getAudioInputStream(new ByteArrayInputStream(input.readAllBytes()))) {
                            assertEquals(AudioFormat.Encoding.PCM_SIGNED, audio.getFormat().getEncoding());
                            assertEquals(16, audio.getFormat().getSampleSizeInBits());
                            assertEquals(44100, audio.getFormat().getSampleRate());
                            assertEquals(1, audio.getFormat().getChannels());
                        }
                    }
                } else if ("image/svg+xml".equals(resource.mediaType())) {
                    svgs++;
                }
            }
        }
        assertEquals(21, items);
        assertEquals(21, wavs);
        assertEquals(63, svgs);
    }
}
