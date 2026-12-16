package repository

import (
	"encoding/json"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm/clause"
)

// GetSettings 返回 public 和 private 两行配置。
func GetSettings() (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return model.Settings{}, err
	}
	var items []model.Setting
	if err := db.Find(&items).Error; err != nil {
		return model.Settings{}, err
	}
	result := model.Settings{}
	for _, item := range items {
		if item.Key == model.SettingKeyPrivate {
			_ = json.Unmarshal(item.Value, &result.Private)
		} else if item.Key == model.SettingKeyPublic {
			_ = json.Unmarshal(item.Value, &result.Public)
		}
	}
	return result, nil
}

// SaveSettings 保存 public 和 private 两行配置。
func SaveSettings(settings model.Settings, now string) (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return settings, err
	}
	publicValue, _ := json.Marshal(settings.Public)
	privateValue, _ := json.Marshal(settings.Private)
	items := []model.Setting{
		{Key: model.SettingKeyPublic, Value: publicValue, CreatedAt: now, UpdatedAt: now},
		{Key: model.SettingKeyPrivate, Value: privateValue, CreatedAt: now, UpdatedAt: now},
	}
	err = db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&items).Error
	return settings, err
}

// 首页轮播独立保存，避免与渠道、存储等系统设置相互覆盖。
func GetHomeBanners() (*model.HomeBanners, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var rows []model.Setting
	if err := db.Where(map[string]any{"key": model.SettingKeyHomeBanners}).Limit(1).Find(&rows).Error; err != nil || len(rows) == 0 {
		return nil, err
	}
	var cfg model.HomeBanners
	if err := json.Unmarshal(rows[0].Value, &cfg); err != nil {
		return nil, err
	}
	return &cfg, nil
}

func SaveHomeBanners(cfg model.HomeBanners, now string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	value, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	item := model.Setting{Key: model.SettingKeyHomeBanners, Value: value, CreatedAt: now, UpdatedAt: now}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&item).Error
}

// GetAnnouncements reads the independently stored top announcement configuration.
func GetAnnouncements() (*model.Announcements, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var rows []model.Setting
	if err := db.Where(map[string]any{"key": model.SettingKeyAnnouncements}).Limit(1).Find(&rows).Error; err != nil || len(rows) == 0 {
		return nil, err
	}
	var cfg model.Announcements
	if err := json.Unmarshal(rows[0].Value, &cfg); err != nil {
		return nil, err
	}
	return &cfg, nil
}

func SaveAnnouncements(cfg model.Announcements, now string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	value, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	item := model.Setting{Key: model.SettingKeyAnnouncements, Value: value, CreatedAt: now, UpdatedAt: now}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&item).Error
}
