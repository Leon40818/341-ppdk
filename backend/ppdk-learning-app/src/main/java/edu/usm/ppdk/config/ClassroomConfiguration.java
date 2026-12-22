package edu.usm.ppdk.config;

import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.adapter.repository.IClassroomDeviceRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IDeviceLiveStateRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IHelpRequestRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IPairingTokenRepository;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.classroom.service.impl.ClassroomServiceImpl;
import edu.usm.ppdk.infrastructure.adapter.port.InProcessClassroomEventBus;
import edu.usm.ppdk.infrastructure.adapter.repository.ClassroomDeviceRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.DeviceLiveStateRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.HelpRequestRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.PairingTokenRepository;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.time.Clock;

@Configuration(proxyBeanMethods = false)
@Profile("db")
@EnableScheduling
public class ClassroomConfiguration {
    @Bean
    public IClassroomDeviceRepository classroomDevices(IClassroomDao dao) {
        return new ClassroomDeviceRepository(dao);
    }

    @Bean
    public IPairingTokenRepository pairingTokens(IClassroomDao dao) {
        return new PairingTokenRepository(dao);
    }

    @Bean
    public IDeviceLiveStateRepository deviceLiveStates(IClassroomDao dao) {
        return new DeviceLiveStateRepository(dao);
    }

    @Bean
    public IHelpRequestRepository helpRequests(IClassroomDao dao) {
        return new HelpRequestRepository(dao);
    }

    @Bean
    public IClassroomRealtimePort classroomRealtimePort() {
        return new InProcessClassroomEventBus();
    }

    @Bean
    public IClassroomService classroomService(
            IClassroomDeviceRepository devices,
            IPairingTokenRepository tokens,
            IDeviceLiveStateRepository liveStates,
            IHelpRequestRepository helpRequests,
            Clock clock,
            @Value("${ppdk.classroom.max-paired-devices:10}") int maxPairedDevices) {
        return new ClassroomServiceImpl(devices, tokens, liveStates, helpRequests, clock, maxPairedDevices);
    }
}
