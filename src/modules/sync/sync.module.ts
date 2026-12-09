import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { NetworkDiscoveryService } from '../../common/services/network-discovery.service';
import { SyncFileManifest } from './entities/sync-file-manifest.entity';
import { SyncOutbox } from './entities/sync-outbox.entity';
import { SyncState } from './entities/sync-state.entity';
import { NetworkController } from './network.controller';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { SyncSubscriber } from './sync.subscriber';

@Module({
	imports: [
		TypeOrmModule.forFeature([SyncOutbox, SyncState, SyncFileManifest]),
	],
	controllers: [SyncController, NetworkController],
	providers: [SyncService, SyncSubscriber, NetworkDiscoveryService, CloudStorageService],
	exports: [SyncService, NetworkDiscoveryService, CloudStorageService],
})
export class SyncModule {}
