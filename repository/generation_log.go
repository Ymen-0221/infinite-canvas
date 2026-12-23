package repository

import (
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

func ListVideoGenerationLogs(userID string, limit int) ([]model.VideoGenerationLog, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 500
	}
	var logs []model.VideoGenerationLog
	err = db.Where("user_id = ? AND deleted_at = ?", userID, "").Order("created_at DESC").Limit(limit).Find(&logs).Error
	return logs, err
}

func HasAnyVideoGenerationLog(userID string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var count int64
	err = db.Model(&model.VideoGenerationLog{}).Where("user_id = ?", userID).Count(&count).Error
	return count > 0, err
}

func UpsertVideoGenerationLogs(userID string, logs []model.VideoGenerationLog) error {
	db, err := DB()
	if err != nil {
		return err
	}
	for _, log := range logs {
		log.UserID = userID
		if strings.TrimSpace(log.ID) == "" || isDeletedVideoGenerationLog(userID, log) {
			continue
		}
		var existing model.VideoGenerationLog
		found := false
		if err := db.Where("user_id = ? AND id = ?", userID, log.ID).First(&existing).Error; err == nil {
			found = true
		} else if log.TaskID != "" {
			if err := db.Where("user_id = ? AND deleted_at = ? AND task_id = ?", userID, "", log.TaskID).First(&existing).Error; err == nil {
				found = true
			}
		}
		if !found && log.VideoID != "" {
			if err := db.Where("user_id = ? AND deleted_at = ? AND video_id = ?", userID, "", log.VideoID).First(&existing).Error; err == nil {
				found = true
			}
		}
		if found {
			log.ID = existing.ID
			log.UserID = userID
			log.DeletedAt = ""
		}
		if err := db.Save(&log).Error; err != nil {
			return err
		}
	}
	return nil
}

func SoftDeleteVideoGenerationLog(userID string, id string, deletedAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	var log model.VideoGenerationLog
	err = db.Where("user_id = ? AND (id = ? OR task_id = ? OR video_id = ?)", userID, id, id, id).First(&log).Error
	if err != nil {
		return nil
	}
	return db.Model(&log).Updates(map[string]any{
		"deleted_at":   deletedAt,
		"updated_at":   deletedAt,
		"payload_json": "",
	}).Error
}

func SoftDeleteVideoGenerationLogs(userID string, ids []string, deletedAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	keys := generationLogIdentityValues(ids...)
	if len(keys) == 0 {
		return nil
	}
	return db.Model(&model.VideoGenerationLog{}).
		Where("user_id = ? AND (id IN ? OR task_id IN ? OR video_id IN ?)", userID, keys, keys, keys).
		Updates(map[string]any{
			"deleted_at":   deletedAt,
			"updated_at":   deletedAt,
			"payload_json": "",
		}).Error
}

func CleanupDeletedVideoGenerationLogs(before string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("deleted_at <> ? AND deleted_at < ?", "", before).Delete(&model.VideoGenerationLog{}).Error
}

func ListImageGenerationLogs(userID string, limit int) ([]model.ImageGenerationLog, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 500
	}
	var logs []model.ImageGenerationLog
	err = db.Where("user_id = ? AND deleted_at = ?", userID, "").Order("created_at DESC").Limit(limit).Find(&logs).Error
	return logs, err
}

func HasAnyImageGenerationLog(userID string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var count int64
	err = db.Model(&model.ImageGenerationLog{}).Where("user_id = ?", userID).Count(&count).Error
	return count > 0, err
}

func GetHistoryImage(userID, id string, preview bool) (model.ImageGenerationAsset, error) {
	var asset model.ImageGenerationAsset
	db, err := DB()
	if err != nil {
		return asset, err
	}
	query := db.Model(&model.ImageGenerationAsset{}).Where("user_id = ? AND id = ?", userID, id)
	if preview {
		if err := query.Select("preview").Take(&asset).Error; err != nil || len(asset.Preview) > 0 {
			return asset, err
		}
	}
	err = query.Select("original", "content_type").Take(&asset).Error
	return asset, err
}

func storeHistoryImages(tx *gorm.DB, log model.ImageGenerationLog) error {
	for _, asset := range log.Assets {
		asset.UserID = log.UserID
		asset.LogID = log.ID
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&asset).Error; err != nil {
			return err
		}
	}
	return nil
}

// Compare the original payload so a concurrent save or delete always wins.
func CompactImageGenerationLog(log model.ImageGenerationLog, original string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Session(&gorm.Session{Logger: logger.Discard}).Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND id = ? AND deleted_at = ? AND payload_json = ?", log.UserID, log.ID, "", original).UpdateColumn("payload_json", log.PayloadJSON)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return storeHistoryImages(tx, log)
	})
}

func UpsertImageGenerationLogs(userID string, logs []model.ImageGenerationLog) error {
	db, err := DB()
	if err != nil {
		return err
	}
	for _, log := range logs {
		if strings.TrimSpace(log.ID) == "" {
			continue
		}
		log.UserID = userID
		err = db.Session(&gorm.Session{Logger: logger.Discard}).Transaction(func(tx *gorm.DB) error {
			keys := generationLogIdentityValues(log.ID, log.TaskID, log.ImageID)
			var count int64
			if err := tx.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND deleted_at <> ? AND (id IN ? OR task_id IN ? OR image_id IN ?)", userID, "", keys, keys, keys).Count(&count).Error; err != nil || count > 0 {
				return err
			}
			for _, lookup := range []struct{ column, value string }{{"id", log.ID}, {"task_id", log.TaskID}, {"image_id", log.ImageID}} {
				if lookup.value == "" {
					continue
				}
				var existing model.ImageGenerationLog
				err := tx.Select("id").Where("user_id = ? AND deleted_at = ? AND "+lookup.column+" = ?", userID, "", lookup.value).Take(&existing).Error
				if errors.Is(err, gorm.ErrRecordNotFound) {
					continue
				}
				if err != nil {
					return err
				}
				log.ID = existing.ID
				if err := tx.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND id = ? AND deleted_at = ?", userID, log.ID, "").Select("*").Updates(&log).Error; err != nil {
					return err
				}
				return storeHistoryImages(tx, log)
			}
			if err := tx.Create(&log).Error; err != nil {
				return err
			}
			return storeHistoryImages(tx, log)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func SoftDeleteImageGenerationLog(userID string, id string, deletedAt string) error {
	return SoftDeleteImageGenerationLogs(userID, []string{id}, deletedAt)
}

func SoftDeleteImageGenerationLogs(userID string, ids []string, deletedAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	keys := generationLogIdentityValues(ids...)
	if len(keys) == 0 {
		return nil
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var logIDs []string
		if err := tx.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND (id IN ? OR task_id IN ? OR image_id IN ?)", userID, keys, keys, keys).Pluck("id", &logIDs).Error; err != nil || len(logIDs) == 0 {
			return err
		}
		if err := tx.Where("user_id = ? AND log_id IN ?", userID, logIDs).Delete(&model.ImageGenerationAsset{}).Error; err != nil {
			return err
		}
		return tx.Model(&model.ImageGenerationLog{}).Where("user_id = ? AND id IN ?", userID, logIDs).Updates(map[string]any{"deleted_at": deletedAt, "updated_at": deletedAt, "payload_json": ""}).Error
	})
}

func CleanupDeletedImageGenerationLogs(before string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Where("deleted_at <> ? AND deleted_at < ?", "", before).Delete(&model.ImageGenerationLog{}).Error
}

func isDeletedVideoGenerationLog(userID string, log model.VideoGenerationLog) bool {
	db, err := DB()
	if err != nil {
		return false
	}
	keys := generationLogIdentityValues(log.ID, log.TaskID, log.VideoID)
	if len(keys) == 0 {
		return false
	}
	var count int64
	_ = db.Model(&model.VideoGenerationLog{}).
		Where("user_id = ? AND deleted_at <> ? AND (id IN ? OR task_id IN ? OR video_id IN ?)", userID, "", keys, keys, keys).
		Count(&count).Error
	return count > 0
}

func generationLogIdentityValues(values ...string) []string {
	result := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && !seen[value] {
			result = append(result, value)
			seen[value] = true
		}
	}
	return result
}
