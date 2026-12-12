import React, { useState, useEffect } from 'react';
import { getCarriers, createCarrier, updateCarrier, deleteCarrier } from '../services/api';
import CarrierUsersPanel from './CarrierUsersPanel';
import './CarrierManager.css';

const CarrierManager = () => {
  const [carriers, setCarriers] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [usersCarrierId, setUsersCarrierId] = useState(null);
  const [editingCarrier, setEditingCarrier] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    aliases: '',
    billTo: {
      name: '',
      cityStateZip: '',
      phone: ''
    },
    usdot: '',
    mcNumber: '',
    myCarrierPacketPassword: '',
    rmisId: '',
    rmisZip: '',
    highwayPhone: ''
  });

  useEffect(() => {
    loadCarriers();
  }, []);

  const loadCarriers = async () => {
    try {
      const data = await getCarriers();
      setCarriers(data);
    } catch (error) {
      console.error('Failed to load carriers:', error);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const submitData = {
        ...formData,
        aliases: formData.aliases ? formData.aliases.split(',').map(a => a.trim()).filter(a => a) : []
      };

      if (editingCarrier) {
        await updateCarrier(editingCarrier._id, submitData);
      } else {
        await createCarrier(submitData);
      }
      
      setShowForm(false);
      setEditingCarrier(null);
      setFormData({
        name: '',
        aliases: '',
        billTo: {
          name: '',
          cityStateZip: '',
          phone: ''
        },
        usdot: '',
        mcNumber: '',
        myCarrierPacketPassword: '',
        rmisId: '',
        rmisZip: '',
        highwayPhone: ''
      });
      loadCarriers();
    } catch (error) {
      alert('Failed to save carrier: ' + (error.response?.data?.error || error.message));
    }
  };

  const handleEdit = (carrier) => {
    setEditingCarrier(carrier);
    setFormData({
      name: carrier.name || '',
      aliases: carrier.aliases ? carrier.aliases.join(', ') : '',
      billTo: carrier.billTo || {
        name: '',
        cityStateZip: '',
        phone: ''
      },
      usdot: carrier.usdot || '',
      mcNumber: carrier.mcNumber || '',
      myCarrierPacketPassword: carrier.myCarrierPacketPassword || '',
      rmisId: carrier.rmisId || '',
      rmisZip: carrier.rmisZip || '',
      highwayPhone: carrier.highwayPhone || ''
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this carrier? Portal users for this carrier will also be removed.')) {
      return;
    }
    try {
      await deleteCarrier(id);
      loadCarriers();
    } catch (error) {
      alert('Failed to delete carrier: ' + (error.response?.data?.error || error.message));
    }
  };

  return (
    <div className="carrier-manager">
      <div className="manager-header">
        <h3>Carriers</h3>
        <button onClick={() => {
          setShowForm(!showForm);
          if (showForm) {
            setEditingCarrier(null);
            setFormData({
              name: '',
              aliases: '',
              billTo: {
                name: '',
                cityStateZip: '',
                phone: ''
              },
              usdot: '',
              mcNumber: '',
              myCarrierPacketPassword: '',
              rmisId: '',
              rmisZip: '',
              highwayPhone: ''
            });
          }
        }} className="add-btn">
          {showForm ? 'Cancel' : '+ Add Carrier'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="carrier-form">
          <div className="form-group">
            <label>Carrier Name *</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              required
            />
          </div>

          <div className="form-group">
            <label>Aliases (comma-separated)</label>
            <input
              type="text"
              value={formData.aliases}
              onChange={(e) => setFormData({ ...formData, aliases: e.target.value })}
              placeholder="Alias1, Alias2, ..."
            />
          </div>

          <div className="form-section">
            <h4>Bill To Information</h4>
            <div className="form-group">
              <label>Name</label>
              <input
                type="text"
                value={formData.billTo.name}
                onChange={(e) => setFormData({
                  ...formData,
                  billTo: { ...formData.billTo, name: e.target.value }
                })}
              />
            </div>
            <div className="form-group">
              <label>City, State ZIP</label>
              <input
                type="text"
                value={formData.billTo.cityStateZip}
                onChange={(e) => setFormData({
                  ...formData,
                  billTo: { ...formData.billTo, cityStateZip: e.target.value }
                })}
              />
            </div>
            <div className="form-group">
              <label>Phone</label>
              <input
                type="text"
                value={formData.billTo.phone}
                onChange={(e) => setFormData({
                  ...formData,
                  billTo: { ...formData.billTo, phone: e.target.value }
                })}
              />
            </div>
          </div>

          <div className="form-section">
            <h4>Driver board — carrier credentials</h4>
            <p className="form-section-hint">Shown on the driver board for this carrier.</p>
            <div className="form-group">
              <label>USDOT #</label>
              <input
                type="text"
                value={formData.usdot}
                onChange={(e) => setFormData({ ...formData, usdot: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="form-group">
              <label>MC #</label>
              <input
                type="text"
                value={formData.mcNumber}
                onChange={(e) => setFormData({ ...formData, mcNumber: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="form-group">
              <label>MyCarrierPacket password</label>
              <input
                type="text"
                value={formData.myCarrierPacketPassword}
                onChange={(e) => setFormData({ ...formData, myCarrierPacketPassword: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="form-group">
              <label>RMIS ID</label>
              <input
                type="text"
                value={formData.rmisId}
                onChange={(e) => setFormData({ ...formData, rmisId: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="form-group">
              <label>RMIS ZIP</label>
              <input
                type="text"
                value={formData.rmisZip}
                onChange={(e) => setFormData({ ...formData, rmisZip: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="form-group">
              <label>Highway phone #</label>
              <input
                type="text"
                value={formData.highwayPhone}
                onChange={(e) => setFormData({ ...formData, highwayPhone: e.target.value })}
                placeholder="XXX-XXX-XXXX"
                autoComplete="off"
              />
            </div>
          </div>

          <div className="form-actions">
            <button type="submit">{editingCarrier ? 'Update' : 'Create'}</button>
            <button type="button" onClick={() => {
              setShowForm(false);
              setEditingCarrier(null);
            }}>Cancel</button>
          </div>
        </form>
      )}

      <div className="carriers-list">
        {carriers.map(carrier => (
          <div key={carrier._id} className="carrier-block">
            <div className="carrier-item">
              <div className="carrier-info">
                <strong>{carrier.name}</strong>
                {carrier.aliases && carrier.aliases.length > 0 && (
                  <span className="aliases"> ({carrier.aliases.join(', ')})</span>
                )}
                {carrier.billTo && carrier.billTo.name && (
                  <div className="bill-to-info">
                    <small>Bill To: {carrier.billTo.name}</small>
                  </div>
                )}
              </div>
              <div className="carrier-actions">
                <button onClick={() => handleEdit(carrier)} className="edit-btn" type="button">Edit</button>
                <button
                  type="button"
                  className="users-btn"
                  onClick={() => setUsersCarrierId(usersCarrierId === carrier._id ? null : carrier._id)}
                >
                  {usersCarrierId === carrier._id ? 'Hide users' : 'Users'}
                </button>
                <button onClick={() => handleDelete(carrier._id)} className="delete-btn" type="button">Delete</button>
              </div>
            </div>
            {usersCarrierId === carrier._id && (
              <CarrierUsersPanel carrierId={carrier._id} carrierName={carrier.name} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default CarrierManager;

