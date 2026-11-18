const systemController = require('./mikrotik/systemController');
const userController = require('./mikrotik/userController');
const pppController = require('./mikrotik/pppController');
const interfaceController = require('./mikrotik/interfaceController');
const wirelessController = require('./mikrotik/wirelessController');
const networkController = require('./mikrotik/networkController');
const queueController = require('./mikrotik/queueController');
const mikrotikService = require('../services/mikrotikService');

class MikrotikController {
  // System methods
  testConnection = systemController.testConnection;
  getSystemIdentity = systemController.getSystemIdentity;
  getSystemResource = systemController.getSystemResource;
  getSystemClock = systemController.getSystemClock;
  monitorSystemResource = systemController.monitorSystemResource;
  getSystemLog = systemController.getSystemLog;
  rebootSystem = async (req, res, next) => {
    try { const r = await mikrotikService.rebootSystem(); res.json(r); } catch (e) { next(e); }
  };

  // User management methods
  updateUserStatus = userController.updateUserStatus;
  regenerateUserCredentials = userController.regenerateUserCredentials;
  createPPPSecret = userController.createPPPSecret;
  removeUser = userController.removeUser;
  deletePPPSecret = async (req, res, next) => {
    try {
      const name = req.params.name || req.params.id || req.params.username;
      const r = await mikrotikService.deletePPPSecret(name);
      res.json(r);
    } catch (e) { next(e); }
  };
  disconnectPPPUser = userController.disconnectPPPUser;

  // PPP management methods
  getPPPSecrets = pppController.getPPPSecrets;
  getActivePPPConnections = pppController.getActivePPPConnections;
  getPPPProfiles = pppController.getPPPProfiles;
  updatePPPSecret = pppController.updatePPPSecret;
  removeActiveConnection = pppController.removeActiveConnection;

  // Interface management methods
  getInterfaces = interfaceController.getInterfaces;
  getInterfaceDetails = interfaceController.getInterfaceDetails;
  enableInterface = interfaceController.enableInterface;
  disableInterface = interfaceController.disableInterface;
  monitorInterfaceTraffic = interfaceController.monitorInterfaceTraffic;

  // Wireless management methods
  getWirelessInterfaces = wirelessController.getWirelessInterfaces;
  getWirelessSecurityProfiles = wirelessController.getWirelessSecurityProfiles;
  getWirelessRegistrationTable = wirelessController.getWirelessRegistrationTable;
  scanWireless = wirelessController.scanWireless;
  enableWireless = async (req, res, next) => {
    try { const r = await mikrotikService.setWirelessEnabled(req.params.interface, true); res.json(r); } catch (e) { next(e); }
  };
  disableWireless = async (req, res, next) => {
    try { const r = await mikrotikService.setWirelessEnabled(req.params.interface, false); res.json(r); } catch (e) { next(e); }
  };

  // Network management methods
  getIPAddresses = networkController.getIPAddresses;
  getRoutes = networkController.getRoutes;
  getDNSSettings = networkController.getDNSSettings;
  getDHCPServers = networkController.getDHCPServers;
  getFirewallRules = networkController.getFirewallRules;
  addIPAddress = async (req, res, next) => {
    try {
      const { address, network, interface: iface } = req.body;
      if (!address || !iface) return res.status(400).json({ success: false, message: 'address and interface required' });
      const r = await mikrotikService.addIPAddress(address, network, iface);
      res.json(r);
    } catch (e) { next(e); }
  };

  // Queue management methods
  getSimpleQueues = queueController.getSimpleQueues;
  getQueueTree = queueController.getQueueTree;
  createSimpleQueue = queueController.createSimpleQueue;
  updateSimpleQueue = queueController.updateSimpleQueue;
  deleteSimpleQueue = queueController.deleteSimpleQueue;
}

module.exports = new MikrotikController();
